import { describe, expect, it } from '@jest/globals';
import { Extraction } from '../src/extraction.js';

// A realistic answer from the model, used as the base for each case.
const valid = {
  title: 'Advertisement code for stock brokers',
  circular_no: 'SEBI/HO/MIRSD/2026/101',
  issued_date: '2026-12-17',
  summary: 'Stock brokers must get their advertisements approved by the exchange before publishing.',
  applies_to: ['stock_brokers', 'stock_exchanges'],
  obligations: [
    { action: 'Get every advertisement pre-approved', deadline: '2027-01-31', deadline_text: 'by January 31, 2027' },
    { action: 'Report violations to the exchange', deadline: null, deadline_text: 'within 30 days' },
  ],
};

describe('Extraction schema (validates the LLM answer)', () => {
  it('accepts a valid answer', () => {
    expect(Extraction.safeParse(valid).success).toBe(true);
  });

  it('accepts nulls where the circular has no number or date', () => {
    const r = Extraction.safeParse({ ...valid, circular_no: null, issued_date: null, obligations: [] });
    expect(r.success).toBe(true);
  });

  it('rejects a date that is not YYYY-MM-DD', () => {
    expect(Extraction.safeParse({ ...valid, issued_date: '17/12/2026' }).success).toBe(false);
  });

  it('rejects an impossible date', () => {
    expect(Extraction.safeParse({ ...valid, issued_date: '2026-02-30' }).success).toBe(false);
  });

  it('rejects a category outside the allowed list', () => {
    expect(Extraction.safeParse({ ...valid, applies_to: ['banks'] }).success).toBe(false);
  });

  it('rejects an empty applies_to', () => {
    expect(Extraction.safeParse({ ...valid, applies_to: [] }).success).toBe(false);
  });

  it('rejects a missing summary', () => {
    const { summary: _omit, ...withoutSummary } = valid;
    expect(Extraction.safeParse(withoutSummary).success).toBe(false);
  });

  it('rejects an obligation deadline in free text instead of a date', () => {
    const r = Extraction.safeParse({
      ...valid,
      obligations: [{ action: 'File the report', deadline: 'within 30 days', deadline_text: null }],
    });
    expect(r.success).toBe(false);
  });
});
