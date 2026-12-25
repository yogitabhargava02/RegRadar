import { ReceiveMessageCommand, type Message } from '@aws-sdk/client-sqs';
import { z } from 'zod';
import { sqs } from './aws.js';
import { config } from './config.js';
import { pool } from './db.js';
import { downloadPdf, extractText } from './pdf.js';

// The only shape the upload API puts on the queue. Anything else is a poison message.
const JobMessage = z.object({ circularId: z.string().uuid() });

// Below this, the PDF is almost certainly scanned images with no text layer.
const MIN_TEXT_LENGTH = 100;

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

  console.log(`[worker] ${circularId}: extracted ${text.length} characters`);
  console.log(text.slice(0, 300));

  // Next module: send the text to Gemini, validate the answer with Zod, save it,
  // then delete the message. Until then the message is not deleted, so SQS hands it
  // back after the visibility timeout (120s) and moves it to the DLQ after 3 tries.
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
      } catch (err) {
        // Leave the message in the queue: SQS retries it after the visibility timeout.
        console.error(`[worker] message ${message.MessageId} failed:`, err);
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
