CREATE TABLE IF NOT EXISTS nexus_ai_global_monthly_budget_usage (
  month_start DATE PRIMARY KEY,
  reserved_units BIGINT NOT NULL DEFAULT 0 CHECK (reserved_units >= 0),
  spent_units BIGINT NOT NULL DEFAULT 0 CHECK (spent_units >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Carry existing current-month usage into the shared ledger before the new cap is used.
WITH current_period AS (
  SELECT date_trunc('month', now() AT TIME ZONE 'UTC')::date AS month_start
)
INSERT INTO nexus_ai_global_monthly_budget_usage(month_start, spent_units, reserved_units)
SELECT current_period.month_start,
       COALESCE(SUM(usage.spent_units), 0),
       COALESCE(SUM(usage.reserved_units), 0)
FROM current_period
LEFT JOIN nexus_provider_budget_usage AS usage
  ON usage.period_type = 'month'
 AND usage.period_start = current_period.month_start
GROUP BY current_period.month_start
ON CONFLICT (month_start) DO NOTHING;
