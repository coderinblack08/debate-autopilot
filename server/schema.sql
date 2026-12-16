-- Who may use the server, and what they've spent. Safe to run again.

CREATE TABLE IF NOT EXISTS invites (
  -- SHA-256 of the access code; the code itself is only ever shown when it's made.
  code_hash TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  -- Micro-dollars of Claude usage allowed per calendar month (UTC). 1,000,000 = $1.
  monthly_limit INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS usage (
  code_hash TEXT NOT NULL REFERENCES invites (code_hash),
  -- YYYY-MM, UTC.
  month TEXT NOT NULL,
  -- Micro-dollars, including amounts held for requests still running.
  spent INTEGER NOT NULL DEFAULT 0,
  requests INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (code_hash, month)
);
