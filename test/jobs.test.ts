import { describe, expect, it } from '@jest/globals';
import { errorMessage, MAX_RECEIVES, parseJob, receiveCountOf, statusAfterFailure } from '../src/jobs.js';

const id = '3f2b8c1e-4a5d-4e6f-9a7b-1c2d3e4f5a6b';

describe('parseJob (queue message body)', () => {
  it('reads a valid job', () => {
    expect(parseJob(JSON.stringify({ circularId: id }))).toEqual({ circularId: id });
  });

  it.each([
    ['not JSON', 'hello'],
    ['empty body', ''],
    ['missing body', undefined],
    ['wrong field', JSON.stringify({ id })],
    ['id is not a uuid', JSON.stringify({ circularId: 'abc' })],
  ])('returns null for a poison message: %s', (_name, body) => {
    expect(parseJob(body)).toBeNull();
  });
});

describe('receiveCountOf (which try this is)', () => {
  it('reads the SQS attribute, which is a string', () => {
    expect(receiveCountOf({ ApproximateReceiveCount: '2' })).toBe(2);
  });

  it('treats a missing or broken attribute as the first try', () => {
    expect(receiveCountOf(undefined)).toBe(1);
    expect(receiveCountOf({})).toBe(1);
    expect(receiveCountOf({ ApproximateReceiveCount: 'x' })).toBe(1);
  });
});

describe('statusAfterFailure (retry rule, matches the DLQ redrive policy)', () => {
  it('puts the row back to queued before the last try, so SQS retries it', () => {
    expect(statusAfterFailure(1)).toBe('queued');
    expect(statusAfterFailure(2)).toBe('queued');
  });

  it('marks the row failed on the last try, when SQS moves the message to the DLQ', () => {
    expect(MAX_RECEIVES).toBe(3);
    expect(statusAfterFailure(3)).toBe('failed');
    expect(statusAfterFailure(4)).toBe('failed');
  });
});

describe('errorMessage (stored in last_error)', () => {
  it('uses the message of an Error and stringifies anything else', () => {
    expect(errorMessage(new Error('Gemini 429'))).toBe('Gemini 429');
    expect(errorMessage('plain text')).toBe('plain text');
  });

  it('caps the length', () => {
    expect(errorMessage(new Error('x'.repeat(5000)))).toHaveLength(1000);
  });
});
