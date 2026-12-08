ALTER TABLE nexus_provider_metrics
  ADD COLUMN IF NOT EXISTS input_tokens BIGINT CHECK (input_tokens IS NULL OR input_tokens >= 0),
  ADD COLUMN IF NOT EXISTS output_tokens BIGINT CHECK (output_tokens IS NULL OR output_tokens >= 0),
  ADD COLUMN IF NOT EXISTS estimated_cost_micro_usd BIGINT CHECK (estimated_cost_micro_usd IS NULL OR estimated_cost_micro_usd >= 0),
  ADD COLUMN IF NOT EXISTS actual_cost_micro_usd BIGINT CHECK (actual_cost_micro_usd IS NULL OR actual_cost_micro_usd >= 0),
  ADD COLUMN IF NOT EXISTS actual_cost_confirmed BOOLEAN NOT NULL DEFAULT FALSE;
