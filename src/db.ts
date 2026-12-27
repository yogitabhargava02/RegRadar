import { readFileSync } from 'node:fs';
import pg from 'pg';
import { config } from './config.js';

// Postgres DATE has no time or timezone. By default pg turns it into a JS Date at local
// midnight, which shifts the day when serialized to UTC. Keep it as the 'YYYY-MM-DD' string.
const DATE_OID = 1082;
pg.types.setTypeParser(DATE_OID, (value) => value);

// On AWS, RDS requires an encrypted connection. Verifying its certificate against Amazon's CA
// bundle (rejectUnauthorized defaults to true) also proves we are talking to the real database.
// Locally DATABASE_SSL_CA is unset and Docker Postgres is used without SSL.
const ssl = config.DATABASE_SSL_CA
  ? { ca: readFileSync(config.DATABASE_SSL_CA, 'utf8') }
  : undefined;

export const pool = new pg.Pool({ connectionString: config.DATABASE_URL, ssl });
