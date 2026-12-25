import { DeleteMessageCommand, ReceiveMessageCommand, type Message } from '@aws-sdk/client-sqs';
import { z } from 'zod';
import { sqs } from './aws.js';
import { config } from './config.js';
import { pool } from './db.js';
import { extract, PROMPT_VERSION } from './extraction.js';
import { downloadPdf, extractText } from './pdf.js';

// The only shape the upload API puts on the queue. Anything else is a poison message.
const JobMessage = z.object({ circularId: z.string().uuid() });

// Below this, the PDF is almost certainly scanned images with no text layer.
const MIN_TEXT_LENGTH = 100;

// Must match maxReceiveCount in the queue's redrive policy: on this receive, a failure
// means SQS will move the message to the DLQ, so the row is marked failed for good.
const MAX_RECEIVES = 3;

let running = true;

async function handle(message: Message): Promise<void> {
  const { circularId } = JobMessage.parse(JSON.parse(message.Body ?? ''));

  // Claim the row: mark it processing and count the attempt. Skips rows already done,
  // because SQS delivers at least once and the same job can arrive twice.
  const { rows } = await pool.query<{ s3_key: string }>(
    `UPDATE circulars
        SET status = 'processing', attempts = attempts + 1, updated_at = now()
      WHERE id = $1 AND status <> 'done'
      RETURNING s3_key`,
    [circularId],
  );
  if (!rows.length) {
    console.log(`[worker] ${circularId}: already done or not found, skipping`);
    return;
  }

  const pdf = await downloadPdf(rows[0].s3_key);
  const text = await extractText(pdf);
  if (text.length < MIN_TEXT_LENGTH) {
    throw new Error(`Only ${text.length} characters of text: scanned PDF without a text layer?`);
  }

  console.log(`[worker] ${circularId}: extracted ${text.length} characters, asking ${config.GEMINI_MODEL}`);
  const result = await extract(text);

  await pool.query(
    `UPDATE circulars
        SET title = $2, circular_no = $3, issued_date = $4, summary = $5,
            applies_to = $6, obligations = $7, model = $8, prompt_version = $9,
            status = 'done', last_error = NULL, updated_at = now()
      WHERE id = $1`,
    [
      circularId,
      result.title,
      result.circular_no,
      result.issued_date,
      result.summary,
      result.applies_to,
      JSON.stringify(result.obligations),
      config.GEMINI_MODEL,
      PROMPT_VERSION,
    ],
  );

  console.log(
    `[worker] ${circularId}: done. applies_to=${result.applies_to.join(',')}, ` +
      `${result.obligations.length} obligations`,
  );
}

// Called only after handle() succeeds. Deleting after the save (not before) means a
// crash in between causes a re-delivery, which the "skip rows already done" check absorbs.
async function deleteMessage(message: Message): Promise<void> {
  await sqs.send(new DeleteMessageCommand({
    QueueUrl: config.SQS_QUEUE_URL,
    ReceiptHandle: message.ReceiptHandle,
  }));
}

// Record why a job failed, so the database shows it without digging through logs.
// Before the last try the row goes back to 'queued' (SQS will retry it);
// on the last try it becomes 'failed' (SQS moves the message to the DLQ).
async function recordFailure(message: Message, err: unknown): Promise<void> {
  const parsed = JobMessage.safeParse(safeJson(message.Body));
  if (!parsed.success) return; // poison message with no usable id: nothing to update

  const receiveCount = Number(message.Attributes?.ApproximateReceiveCount ?? 1);
  const finalTry = receiveCount >= MAX_RECEIVES;
  const errorText = (err instanceof Error ? err.message : String(err)).slice(0, 1000);

  await pool.query(
    `UPDATE circulars
        SET status = $2, last_error = $3, updated_at = now()
      WHERE id = $1 AND status <> 'done'`,
    [parsed.data.circularId, finalTry ? 'failed' : 'queued', errorText],
  );
  console.error(
    `[worker] ${parsed.data.circularId}: try ${receiveCount}/${MAX_RECEIVES} failed` +
      (finalTry ? ', marked failed (message goes to the DLQ)' : ', SQS will retry'),
  );
}

function safeJson(text: string | undefined): unknown {
  try {
    return JSON.parse(text ?? '');
  } catch {
    return undefined;
  }
}

async function main(): Promise<void> {
  console.log(`[worker] started, polling ${config.SQS_QUEUE_URL}`);

  while (running) {
    let messages: Message[] = [];
    try {
      // Long polling: SQS holds the request open up to 20s until a message arrives.
      const res = await sqs.send(new ReceiveMessageCommand({
        QueueUrl: config.SQS_QUEUE_URL,
        MaxNumberOfMessages: 1,
        WaitTimeSeconds: 20,
        MessageSystemAttributeNames: ['ApproximateReceiveCount'], // which try this is
      }));
      messages = res.Messages ?? [];
    } catch (err) {
      // Network or AWS hiccup: wait a bit and poll again instead of crashing the worker.
      console.error('[worker] receive failed, retrying in 5s:', err);
      await new Promise((resolve) => setTimeout(resolve, 5000));
      continue;
    }

    for (const message of messages) {
      try {
        await handle(message);
        await deleteMessage(message);
      } catch (err) {
        // Leave the message in the queue: SQS retries it after the visibility timeout.
        console.error(`[worker] message ${message.MessageId} failed:`, err);
        await recordFailure(message, err).catch((dbErr) =>
          console.error('[worker] could not record the failure:', dbErr),
        );
      }
    }
  }

  await pool.end();
  console.log('[worker] stopped');
}

// Graceful shutdown: finish the current poll and job instead of dying mid-way.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    console.log(`[worker] ${signal} received, stopping after the current poll`);
    running = false;
  });
}

await main();
