import 'dotenv/config';
import { z } from 'zod';

// Fail fast at startup if any env var is missing, instead of crashing later.
const Env = z.object({
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string().url(),
  // Path to the CA certificate bundle for RDS (set on the server). Unset locally: no SSL.
  DATABASE_SSL_CA: z.string().min(1).optional(),
  AWS_REGION: z.string(),
  S3_BUCKET: z.string().min(1),
  SQS_QUEUE_URL: z.string().url(),
  GEMINI_API_KEY: z.string().min(1),
  GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
});

export const config = Env.parse(process.env);
