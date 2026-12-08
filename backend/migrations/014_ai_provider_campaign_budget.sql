CREATE TABLE IF NOT EXISTS nexus_ai_budget_campaign (
  singleton_id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton_id = TRUE),
  started_at TIMESTAMPTZ NOT NULL,
  reserved_units BIGINT NOT NULL DEFAULT 0 CHECK (reserved_units >= 0),
  spent_units BIGINT NOT NULL DEFAULT 0 CHECK (spent_units >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS nexus_ai_provider_budget_usage (
  provider TEXT NOT NULL CHECK (provider IN ('openai', 'grok')),
  week_index INTEGER NOT NULL CHECK (week_index >= 0),
  reserved_units BIGINT NOT NULL DEFAULT 0 CHECK (reserved_units >= 0),
  spent_units BIGINT NOT NULL DEFAULT 0 CHECK (spent_units >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, week_index)
);

ALTER TABLE nexus_provider_budget_reservations
  ADD COLUMN IF NOT EXISTS provider TEXT CHECK (provider IS NULL OR provider IN ('openai', 'grok')),
  ADD COLUMN IF NOT EXISTS provider_week_index INTEGER CHECK (provider_week_index IS NULL OR provider_week_index >= 0);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'nexus_provider_budget_reservations_provider_window_check'
      AND conrelid = 'nexus_provider_budget_reservations'::regclass
  ) THEN
    ALTER TABLE nexus_provider_budget_reservations
      ADD CONSTRAINT nexus_provider_budget_reservations_provider_window_check
      CHECK ((provider IS NULL AND provider_week_index IS NULL) OR (provider IS NOT NULL AND provider_week_index IS NOT NULL));
  END IF;
END $$;
