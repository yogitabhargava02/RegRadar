-- One table. Extraction results live as columns/JSONB, no extra tables needed yet.
CREATE TABLE IF NOT EXISTS circulars (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title         TEXT,
  circular_no   TEXT,
  issued_date   DATE,
  source_url    TEXT,

  -- Storage + idempotency: same PDF uploaded twice = same hash = rejected
  s3_key        TEXT NOT NULL,
  pdf_sha256    CHAR(64) NOT NULL UNIQUE,

  -- Job tracking (you did this at work for the reporting pipeline)
  status        TEXT NOT NULL DEFAULT 'queued'
                CHECK (status IN ('queued', 'processing', 'done', 'failed')),
  attempts      INT  NOT NULL DEFAULT 0,
  last_error    TEXT,

  -- LLM output (validated by Zod before saving)
  summary       TEXT,
  applies_to    TEXT[],          -- e.g. {'stock_brokers','mutual_funds'}
  obligations   JSONB,           -- [{ "action": "...", "deadline": "2027-03-31" }]
  model         TEXT,            -- which LLM produced it
  prompt_version TEXT,           -- so you can re-run when you improve the prompt

  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_circulars_status      ON circulars (status);
CREATE INDEX IF NOT EXISTS idx_circulars_issued_date ON circulars (issued_date DESC);
CREATE INDEX IF NOT EXISTS idx_circulars_applies_to  ON circulars USING GIN (applies_to);
