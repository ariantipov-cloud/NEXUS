-- Additive migration. Apply only after a verified database backup.
CREATE TABLE IF NOT EXISTS nexus_rate_limits (
  bucket_key VARCHAR(200) NOT NULL,
  user_key VARCHAR(128) NOT NULL,
  window_started_at TIMESTAMPTZ NOT NULL,
  request_count INTEGER NOT NULL CHECK (request_count > 0),
  PRIMARY KEY (bucket_key, user_key)
);
CREATE INDEX IF NOT EXISTS nexus_rate_limits_window_idx ON nexus_rate_limits(window_started_at);
