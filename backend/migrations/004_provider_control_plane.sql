-- Provider activation metadata only. API credentials remain in secret storage.
CREATE TABLE IF NOT EXISTS nexus_provider_config (
  singleton_id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton_id = TRUE),
  config JSONB NOT NULL DEFAULT '{"mode":"free","providers":{}}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO nexus_provider_config(singleton_id,config) VALUES(TRUE,'{"mode":"free","providers":{}}'::jsonb) ON CONFLICT(singleton_id) DO NOTHING;
CREATE TABLE IF NOT EXISTS nexus_provider_metrics (
  id BIGSERIAL PRIMARY KEY,
  provider_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  status TEXT NOT NULL,
  latency_ms INTEGER NOT NULL CHECK (latency_ms >= 0),
  error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS nexus_provider_metrics_provider_created_idx ON nexus_provider_metrics(provider_id,created_at DESC);
