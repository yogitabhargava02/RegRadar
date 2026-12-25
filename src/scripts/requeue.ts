// Dev tool: put an existing circular back on the queue, e.g. after a failed run
// or when a test message has expired. Usage: npm run requeue -- <circularId>
import { SendMessageCommand } from '@aws-sdk/client-sqs';
import { sqs } from '../aws.js';
import { config } from '../config.js';
import { pool } from '../db.js';

const circularId = process.argv[2];
if (!circularId) {
  console.error('Usage: npm run requeue -- <circularId>');
  process.exit(1);
}

const { rowCount } = await pool.query(
  `UPDATE circulars SET status = 'queued', updated_at = now() WHERE id = $1`,
  [circularId],
);
if (!rowCount) {
  console.error(`No circular with id ${circularId}`);
  await pool.end();
  process.exit(1);
}

await sqs.send(new SendMessageCommand({
  QueueUrl: config.SQS_QUEUE_URL,
  MessageBody: JSON.stringify({ circularId }),
}));
console.log(`Re-queued ${circularId}`);
await pool.end();
