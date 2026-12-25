// src/config.ts validates the environment at import time. Tests never touch real AWS,
// Postgres or Gemini, so dummy values are enough, and tests also run in CI with no .env.
process.env.DATABASE_URL = 'postgres://test:test@localhost:5432/test';
process.env.AWS_REGION = 'ap-southeast-2';
process.env.S3_BUCKET = 'test-bucket';
process.env.SQS_QUEUE_URL = 'https://sqs.ap-southeast-2.amazonaws.com/000000000000/test-queue';
process.env.GEMINI_API_KEY = 'test-key';
