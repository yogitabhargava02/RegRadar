import { describe, expect, it } from '@jest/globals';
import { buildListQuery, ListQuery } from '../src/search.js';

describe('ListQuery (GET /circulars query validation)', () => {
  it('applies defaults when no filters are given', () => {
    expect(ListQuery.parse({})).toEqual({ limit: 20, offset: 0 });
  });

  it('converts limit and offset from query-string text to numbers', () => {
    expect(ListQuery.parse({ limit: '50', offset: '10' })).toMatchObject({ limit: 50, offset: 10 });
  });

  it.each([
    ['unknown category', { applies_to: 'banks' }],
    ['bad date', { from: '01-12-2026' }],
    ['limit over 100', { limit: '500' }],
    ['negative offset', { offset: '-1' }],
    ['search text too short', { q: 'a' }],
  ])('rejects %s', (_name, query) => {
    expect(ListQuery.safeParse(query).success).toBe(false);
  });
});

describe('buildListQuery (SQL building)', () => {
  it('has no WHERE clause without filters', () => {
    const { sql, params } = buildListQuery(ListQuery.parse({}));
    expect(sql).not.toContain('WHERE');
    expect(sql).toContain('LIMIT $1 OFFSET $2');
    expect(params).toEqual([20, 0]);
  });

  it('numbers each filter as a parameter, in order', () => {
    const { sql, params } = buildListQuery(
      ListQuery.parse({ applies_to: 'stock_brokers', status: 'done', from: '2026-10-01', to: '2026-12-31' }),
    );
    expect(sql).toContain('applies_to @> ARRAY[$1]::text[]');
    expect(sql).toContain('status = $2');
    expect(sql).toContain('issued_date >= $3');
    expect(sql).toContain('issued_date <= $4');
    expect(sql).toContain('LIMIT $5 OFFSET $6');
    expect(params).toEqual(['stock_brokers', 'done', '2026-10-01', '2026-12-31', 20, 0]);
  });

  it('uses the same parameter for both places of the text search', () => {
    const { sql, params } = buildListQuery(ListQuery.parse({ q: 'advertisement' }));
    expect(sql).toContain("title ILIKE '%' || $1 || '%' OR summary ILIKE '%' || $1 || '%'");
    expect(params).toEqual(['advertisement', 20, 0]);
  });

  it('never puts user input into the SQL text (no SQL injection)', () => {
    const attack = "x'; DROP TABLE circulars; --";
    const { sql, params } = buildListQuery(ListQuery.parse({ q: attack }));
    expect(sql).not.toContain('DROP TABLE');
    expect(params[0]).toBe(attack);
  });
});
