-- The feedback tables. Run: npx wrangler d1 execute catai-feedback --remote --file schema.sql
-- See src/md/infrastructure/feedback.md.

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  created TEXT NOT NULL,        -- ISO 8601, UTC
  app TEXT NOT NULL,            -- catchat-desktop, catchat-cli, catai, or catatui
  version TEXT NOT NULL,
  os TEXT NOT NULL,
  model TEXT,
  kind TEXT NOT NULL,           -- feedback, thumbs-down, or error
  text TEXT NOT NULL,           -- can be empty for kind error
  error TEXT,                   -- kind error: the message, the stack trace, and the last stderr lines
  conversation TEXT,            -- markdown, only if the student attached it
  netid TEXT,                   -- only if the student allowed contact
  screenshot_key TEXT,          -- R2 key in catai-feedback-shots, only if the student attached it
  diagnostics TEXT              -- the request log lines (and the raw stream sample), only if the student attached them
);
CREATE INDEX IF NOT EXISTS reports_created ON reports (created);

-- The rate limit: one row for each report. ip_hash is SHA-256 of IP_SALT and the IP address. at is in ms.
CREATE TABLE IF NOT EXISTS hits (
  ip_hash TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS hits_ip_at ON hits (ip_hash, at);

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
