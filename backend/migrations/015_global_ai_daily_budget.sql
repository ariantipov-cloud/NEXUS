CREATE TABLE IF NOT EXISTS nexus_ai_global_daily_budget_usage (
  day_start DATE PRIMARY KEY,
  reserved_units BIGINT NOT NULL DEFAULT 0 CHECK (reserved_units >= 0),
  spent_units BIGINT NOT NULL DEFAULT 0 CHECK (spent_units >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
