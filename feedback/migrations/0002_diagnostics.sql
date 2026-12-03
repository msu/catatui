-- The diagnostics column (reports) and the timings table. Run before the deploy of the Worker that writes them:
-- npx wrangler d1 execute catai-feedback --remote --file migrations/0002_diagnostics.sql
ALTER TABLE reports ADD COLUMN diagnostics TEXT;

-- One row for each model request from a student who turned on "Share request timing". No text and no NetID.
CREATE TABLE IF NOT EXISTS timings (
  install TEXT NOT NULL,        -- a random id of the install
  app TEXT NOT NULL,
  version TEXT NOT NULL,
  os TEXT NOT NULL,
  created TEXT NOT NULL,        -- ISO 8601, UTC: the start of the request
  model TEXT,
  status INTEGER,
  ttfb_ms INTEGER,
  first_ms INTEGER,
  duration_ms INTEGER,
  max_gap_ms INTEGER,
  chunks INTEGER,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  max_tokens INTEGER,
  finish TEXT,
  stop_reason TEXT,
  error_kind TEXT
);
CREATE INDEX IF NOT EXISTS timings_created ON timings (created);
