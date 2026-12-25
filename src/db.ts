import pg from 'pg';
import { config } from './config.js';

// Return Postgres DATE columns as plain 'YYYY-MM-DD' strings. By default pg turns them
// into a JS Date at local midnight, which shifts to the previous day when serialized as
// UTC (in IST, 2026-12-18 became 2026-12-17T18:30:00Z). A date has no time or timezone.
const DATE_OID = 1082;
pg.types.setTypeParser(DATE_OID, (value) => value);

export const pool = new pg.Pool({ connectionString: config.DATABASE_URL });
