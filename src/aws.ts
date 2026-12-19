import { S3Client } from '@aws-sdk/client-s3';
import { SQSClient } from '@aws-sdk/client-sqs';
import { config } from './config.js';

// One client each, reused for every request (creating per request is slow).
// Credentials are read automatically from AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY.
export const s3 = new S3Client({ region: config.AWS_REGION });
export const sqs = new SQSClient({ region: config.AWS_REGION });
