ALTER TABLE nexus_provider_budget_reservations ADD COLUMN IF NOT EXISTS over_budget BOOLEAN NOT NULL DEFAULT FALSE;
