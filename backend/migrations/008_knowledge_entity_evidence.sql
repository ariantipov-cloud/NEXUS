CREATE TABLE IF NOT EXISTS nexus_knowledge_entity_evidence(
 user_id TEXT NOT NULL,
 entity_id TEXT NOT NULL,
 observation_id TEXT NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,entity_id,observation_id),
 FOREIGN KEY(user_id,entity_id) REFERENCES nexus_knowledge_entities(user_id,id) ON DELETE CASCADE,
 FOREIGN KEY(user_id,observation_id) REFERENCES nexus_knowledge_observations(user_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS nexus_knowledge_entity_evidence_observation_idx
 ON nexus_knowledge_entity_evidence(user_id,observation_id);
