CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE IF NOT EXISTS nexus_user_profiles (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id TEXT NOT NULL UNIQUE,
 language TEXT NOT NULL DEFAULT 'ru', timezone TEXT NOT NULL DEFAULT 'UTC',
 location JSONB, interests JSONB NOT NULL DEFAULT '[]'::jsonb,
 exclusions JSONB NOT NULL DEFAULT '[]'::jsonb, preferred_sources JSONB NOT NULL DEFAULT '[]'::jsonb,
 privacy JSONB NOT NULL DEFAULT '{"useLocation":false,"allowProfileLearning":true,"allowNotifications":false}'::jsonb,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS nexus_intentions (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id TEXT NOT NULL, title TEXT NOT NULL,
 description TEXT NOT NULL DEFAULT '', keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
 category TEXT NOT NULL DEFAULT 'general', location TEXT,
 status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused','completed','archived')),
 priority SMALLINT NOT NULL DEFAULT 3 CHECK(priority BETWEEN 1 AND 5), expires_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS nexus_intentions_user_status_idx ON nexus_intentions(user_id,status);
CREATE TABLE IF NOT EXISTS nexus_observations (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), canonical_url TEXT NOT NULL UNIQUE,
 source_id TEXT NOT NULL, source_type TEXT NOT NULL, title TEXT NOT NULL DEFAULT '',
 summary TEXT NOT NULL DEFAULT '', published_at TIMESTAMPTZ, observed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS nexus_observations_published_idx ON nexus_observations(published_at DESC);
CREATE TABLE IF NOT EXISTS nexus_candidate_matches (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id TEXT NOT NULL,
 observation_id UUID NOT NULL REFERENCES nexus_observations(id) ON DELETE CASCADE,
 score NUMERIC(6,5) NOT NULL CHECK(score BETWEEN 0 AND 1), explanation JSONB NOT NULL DEFAULT '[]'::jsonb,
 status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','shown','saved','dismissed')),
 matched_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(user_id,observation_id)
);
CREATE INDEX IF NOT EXISTS nexus_candidate_matches_user_score_idx ON nexus_candidate_matches(user_id,score DESC,matched_at DESC);
CREATE TABLE IF NOT EXISTS nexus_feedback (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id TEXT NOT NULL,
 candidate_match_id UUID REFERENCES nexus_candidate_matches(id) ON DELETE SET NULL,
 feedback_type TEXT NOT NULL CHECK(feedback_type IN ('useful','not_relevant','already_seen','hide_source','save','dismiss')),
 confidence TEXT NOT NULL DEFAULT 'normal' CHECK(confidence IN ('normal','strong')),
 note TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS nexus_feedback_user_created_idx ON nexus_feedback(user_id,created_at DESC);
-- RLS/auth identity binding must be implemented before public multi-tenant exposure.
