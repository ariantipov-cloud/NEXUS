-- Additive only. Does not alter or delete existing user discoveries.
CREATE TABLE IF NOT EXISTS nexus_discovery_attempts (
 id BIGSERIAL PRIMARY KEY,
 interest_id BIGINT NOT NULL REFERENCES nexus_demo_interests(id) ON DELETE CASCADE,
 user_id UUID NOT NULL REFERENCES nexus_demo_users(id) ON DELETE CASCADE,
 ok BOOLEAN NOT NULL,
 found_count INTEGER NOT NULL DEFAULT 0,
 saved_count INTEGER NOT NULL DEFAULT 0,
 error TEXT,
 attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS nexus_discovery_attempts_interest_time_idx ON nexus_discovery_attempts(interest_id,attempted_at DESC);
CREATE TABLE IF NOT EXISTS nexus_discovery_worker_lock (
 lock_name TEXT PRIMARY KEY,
 owner_token UUID NOT NULL,
 expires_at TIMESTAMPTZ NOT NULL,
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
