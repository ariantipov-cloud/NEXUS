-- Normalized, tenant-scoped links between opportunity records and their source evidence.
-- The JSON evidence snapshot remains for API compatibility; this table provides referential integrity.
CREATE UNIQUE INDEX IF NOT EXISTS nexus_opportunities_user_id_id_idx
 ON nexus_opportunities(user_id, id);

CREATE TABLE IF NOT EXISTS nexus_opportunity_evidence (
 user_id TEXT NOT NULL,
 opportunity_id UUID NOT NULL,
 observation_id UUID NOT NULL REFERENCES nexus_observations(id) ON DELETE CASCADE,
 evidence_role TEXT NOT NULL DEFAULT 'supporting'
   CHECK (evidence_role IN ('supporting','contradicting','context')),
 confidence NUMERIC(4,3) CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 1),
 first_linked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id, opportunity_id, observation_id),
 FOREIGN KEY(user_id, opportunity_id) REFERENCES nexus_opportunities(user_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS nexus_opportunity_evidence_observation_idx
 ON nexus_opportunity_evidence(user_id, observation_id);
CREATE INDEX IF NOT EXISTS nexus_opportunity_evidence_opportunity_idx
 ON nexus_opportunity_evidence(user_id, opportunity_id);
