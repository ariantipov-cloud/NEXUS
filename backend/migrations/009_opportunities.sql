CREATE TABLE IF NOT EXISTS nexus_opportunities(
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id TEXT NOT NULL,
 fingerprint TEXT NOT NULL,
 title TEXT NOT NULL,
 kind TEXT NOT NULL,
 subtype TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('detected','emerging','validated','actionable','developing','expired','invalidated')),
 score NUMERIC(6,5) NOT NULL DEFAULT 0,
 confidence NUMERIC(6,5) NOT NULL DEFAULT 0,
 risk NUMERIC(6,5) NOT NULL DEFAULT 1,
 dimensions JSONB NOT NULL DEFAULT '{}'::jsonb,
 hypothesis JSONB NOT NULL DEFAULT '{}'::jsonb,
 evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
 domains JSONB NOT NULL DEFAULT '[]'::jsonb,
 next_actions JSONB NOT NULL DEFAULT '[]'::jsonb,
 first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
 last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
 expires_at TIMESTAMPTZ,
 UNIQUE(user_id,fingerprint)
);
CREATE INDEX IF NOT EXISTS nexus_opportunities_user_status_score_idx
 ON nexus_opportunities(user_id,status,score DESC,last_seen DESC);
CREATE TABLE IF NOT EXISTS nexus_opportunity_feedback(
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id TEXT NOT NULL,
 opportunity_id UUID NOT NULL REFERENCES nexus_opportunities(id) ON DELETE CASCADE,
 feedback_type TEXT NOT NULL CHECK(feedback_type IN ('useful','not_relevant','already_seen','save','dismiss','validated','actionable','invalidated')),
 features JSONB NOT NULL DEFAULT '[]'::jsonb,
 note TEXT NOT NULL DEFAULT '',
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS nexus_opportunity_feedback_user_created_idx
 ON nexus_opportunity_feedback(user_id,created_at DESC);
