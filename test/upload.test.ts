import { beforeEach, describe, expect, it, jest } from '@jest/globals';

// Replace the real Postgres pool and AWS clients before the app is loaded,
// so these tests never touch the network or cost anything.
const query = jest.fn<(sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount: number }>>();
const s3Send = jest.fn<(command: unknown) => Promise<unknown>>();
const sqsSend = jest.fn<(command: unknown) => Promise<unknown>>();

jest.unstable_mockModule('../src/db.js', () => ({ pool: { query } }));
jest.unstable_mockModule('../src/aws.js', () => ({ s3: { send: s3Send }, sqs: { send: sqsSend } }));

const { default: request } = await import('supertest');
const { app } = await import('../src/app.js');

const pdf = Buffer.from('%PDF-1.4 fake circular');
const newId = '3f2b8c1e-4a5d-4e6f-9a7b-1c2d3e4f5a6b';

beforeEach(() => {
  query.mockReset();
  s3Send.mockReset().mockResolvedValue({});
  sqsSend.mockReset().mockResolvedValue({});
});

describe('POST /circulars', () => {
  it('stores a new PDF, queues a job and returns 202', async () => {
    query
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })                 // no row with this hash
      .mockResolvedValueOnce({ rows: [{ id: newId }], rowCount: 1 });   // INSERT ... RETURNING id

    const res = await request(app)
      .post('/circulars')
      .attach('file', pdf, { filename: 'circular.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(202);
    expect(res.body).toEqual({ id: newId, status: 'queued' });
    expect(s3Send).toHaveBeenCalledTimes(1);
    expect(sqsSend).toHaveBeenCalledTimes(1);
    const message = (sqsSend.mock.calls[0][0] as { input: { MessageBody: string } }).input.MessageBody;
    expect(JSON.parse(message)).toEqual({ circularId: newId });
  });

  it('returns 409 for a PDF already uploaded, without touching S3 or SQS', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: newId }], rowCount: 1 });

    const res = await request(app)
      .post('/circulars')
      .attach('file', pdf, { filename: 'circular.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'Already uploaded', id: newId });
    expect(s3Send).not.toHaveBeenCalled();
    expect(sqsSend).not.toHaveBeenCalled();
  });

  it('returns 409 when an identical upload wins the race at INSERT', async () => {
    query
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }); // ON CONFLICT DO NOTHING inserted nothing

    const res = await request(app)
      .post('/circulars')
      .attach('file', pdf, { filename: 'circular.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(409);
    expect(sqsSend).not.toHaveBeenCalled();
  });

  it('returns 400 for a file that is not a PDF', async () => {
    const res = await request(app)
      .post('/circulars')
      .attach('file', Buffer.from('hello'), { filename: 'notes.txt', contentType: 'text/plain' });

    expect(res.status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it('returns 500 and queues nothing when S3 fails', async () => {
    query.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    s3Send.mockRejectedValueOnce(new Error('S3 down'));
    jest.spyOn(console, 'error').mockImplementation(() => {});

    const res = await request(app)
      .post('/circulars')
      .attach('file', pdf, { filename: 'circular.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(500);
    expect(sqsSend).not.toHaveBeenCalled();
  });
});

describe('GET /circulars', () => {
  it('returns 400 with the reason for an invalid filter', async () => {
    const res = await request(app).get('/circulars?applies_to=banks');
    expect(res.status).toBe(400);
    expect(res.body.details).toHaveProperty('applies_to');
    expect(query).not.toHaveBeenCalled();
  });

  it('returns the rows for a valid filter', async () => {
    query.mockResolvedValueOnce({ rows: [{ id: newId, title: 'Advertisement code' }], rowCount: 1 });
    const res = await request(app).get('/circulars?applies_to=stock_brokers&limit=5');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [{ id: newId, title: 'Advertisement code' }], limit: 5, offset: 0 });
    expect(query.mock.calls[0][1]).toEqual(['stock_brokers', 5, 0]);
  });
});

describe('GET /circulars/:id', () => {
  it('returns 404 for a malformed id without querying the database', async () => {
    const res = await request(app).get('/circulars/abc');
    expect(res.status).toBe(404);
    expect(query).not.toHaveBeenCalled();
  });

  it('returns 404 when the circular does not exist', async () => {
    query.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const res = await request(app).get(`/circulars/${newId}`);
    expect(res.status).toBe(404);
  });
});
