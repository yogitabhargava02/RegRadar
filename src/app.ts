import express from 'express';
import { pool } from './db.js';
import { circularsRouter } from './routes/circulars.js';

// The Express app without app.listen(), so tests can send requests to it with supertest.
export const app = express();
app.use(express.json());

app.get('/health', async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ ok: true });
});

app.use('/circulars', circularsRouter);

// Express 5 passes errors from async handlers here automatically.
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err);
  res.status(500).json({ error: 'Internal error' });
});
