import { Router } from 'express';
import multer from 'multer';
import { createHash } from 'node:crypto';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { SendMessageCommand } from '@aws-sdk/client-sqs';
import { s3, sqs } from '../aws.js';
import { pool } from '../db.js';
import { config } from '../config.js';

export const circularsRouter = Router();

// Keep the file in memory (fine for PDFs up to 10 MB), reject anything that isn't a PDF.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(null, file.mimetype === 'application/pdf'),
});

circularsRouter.post('/', upload.single('file'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'Send a PDF in the "file" field' });
  }

  // 1. Idempotency: same bytes -> same hash -> we already have it.
  const sha256 = createHash('sha256').update(req.file.buffer).digest('hex');
  const existing = await pool.query('SELECT id FROM circulars WHERE pdf_sha256 = $1', [sha256]);
  if (existing.rowCount) {
    return res.status(409).json({ error: 'Already uploaded', id: existing.rows[0].id });
  }

  // 2. Store the PDF in S3. Key uses the hash, so a retry overwrites the same object (safe).
  const s3Key = `circulars/${sha256}.pdf`;
  await s3.send(new PutObjectCommand({
    Bucket: config.S3_BUCKET,
    Key: s3Key,
    Body: req.file.buffer,
    ContentType: 'application/pdf',
  }));

  // 3. Create the DB row. ON CONFLICT handles two identical uploads at the same moment.
  const inserted = await pool.query(
    `INSERT INTO circulars (s3_key, pdf_sha256, title, source_url)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (pdf_sha256) DO NOTHING
     RETURNING id`,
    [s3Key, sha256, req.body.title ?? req.file.originalname, req.body.sourceUrl ?? null],
  );
  if (!inserted.rowCount) {
    return res.status(409).json({ error: 'Already uploaded' });
  }
  const id: string = inserted.rows[0].id;

  // 4. Hand the slow work to the worker via SQS.
  await sqs.send(new SendMessageCommand({
    QueueUrl: config.SQS_QUEUE_URL,
    MessageBody: JSON.stringify({ circularId: id }),
  }));

  // 5. 202 = accepted, processing happens later.
  return res.status(202).json({ id, status: 'queued' });
});

circularsRouter.get('/:id', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM circulars WHERE id = $1', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Not found' });
  return res.json(rows[0]);
});
