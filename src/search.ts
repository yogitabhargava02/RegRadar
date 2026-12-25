import { z } from 'zod';
import { APPLIES_TO } from './extraction.js';

// Query parameters for GET /circulars. Validated up front, so bad input gets a 400
// with a reason instead of reaching the database.
export const ListQuery = z.object({
  applies_to: z.enum(APPLIES_TO).optional(),
  status: z.enum(['queued', 'processing', 'done', 'failed']).optional(),
  from: z.iso.date().optional(), // issued on or after, YYYY-MM-DD
  to: z.iso.date().optional(),   // issued on or before, YYYY-MM-DD
  q: z.string().trim().min(2).max(100).optional(), // text search in title and summary
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ListQuery = z.infer<typeof ListQuery>;

// Builds the SQL for the list endpoint from only the filters that were given. Values always
// go in as $n parameters, never pasted into the SQL string, so there is no SQL injection.
export function buildListQuery(query: ListQuery): { sql: string; params: unknown[] } {
  const { applies_to, status, from, to, q, limit, offset } = query;
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (condition: string, value: unknown) => {
    params.push(value);
    where.push(condition.replaceAll('?', `$${params.length}`)); // every ? = this one value
  };
  if (applies_to) add('applies_to @> ARRAY[?]::text[]', applies_to); // uses the GIN index
  if (status) add('status = ?', status);
  if (from) add('issued_date >= ?', from);
  if (to) add('issued_date <= ?', to);
  if (q) add("(title ILIKE '%' || ? || '%' OR summary ILIKE '%' || ? || '%')", q);

  params.push(limit, offset);
  const sql = `SELECT id, title, circular_no, issued_date, status, applies_to, summary, created_at
       FROM circulars
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY issued_date DESC NULLS LAST, created_at DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`;
  return { sql, params };
}
