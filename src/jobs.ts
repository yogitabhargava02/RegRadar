import { z } from 'zod';

// The rules for queue jobs, kept free of AWS and database calls so they can be unit tested.

// The only shape the upload API puts on the queue. Anything else is a poison message.
export const JobMessage = z.object({ circularId: z.uuid() });
export type JobMessage = z.infer<typeof JobMessage>;

// Must match maxReceiveCount in the queue's redrive policy: on this receive, a failure
// means SQS will move the message to the DLQ, so the row is marked failed for good.
export const MAX_RECEIVES = 3;

// Returns the job, or null for a body that is not JSON or not a valid job.
export function parseJob(body: string | undefined): JobMessage | null {
  let json: unknown;
  try {
    json = JSON.parse(body ?? '');
  } catch {
    return null;
  }
  const parsed = JobMessage.safeParse(json);
  return parsed.success ? parsed.data : null;
}

// Which try this is. SQS sends ApproximateReceiveCount as a string; missing means first try.
export function receiveCountOf(attributes: Record<string, string> | undefined): number {
  const count = Number(attributes?.ApproximateReceiveCount ?? 1);
  return Number.isFinite(count) && count >= 1 ? count : 1;
}

// Before the last try the row goes back to 'queued' (SQS will retry it);
// on the last try it becomes 'failed' (SQS moves the message to the DLQ).
export function statusAfterFailure(receiveCount: number): 'queued' | 'failed' {
  return receiveCount >= MAX_RECEIVES ? 'failed' : 'queued';
}

// Error text stored in last_error: always a string, capped so one huge error can't bloat the row.
export function errorMessage(err: unknown, maxLength = 1000): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, maxLength);
}
