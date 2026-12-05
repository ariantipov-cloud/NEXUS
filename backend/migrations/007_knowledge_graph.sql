CREATE TABLE IF NOT EXISTS nexus_knowledge_observations(
 user_id TEXT NOT NULL,id TEXT NOT NULL CHECK(length(id)=64),provider TEXT NOT NULL,source_id TEXT,source_url TEXT,canonical_url TEXT,title TEXT NOT NULL DEFAULT '',body TEXT NOT NULL DEFAULT '',language TEXT,content_type TEXT NOT NULL DEFAULT 'document',published_at TIMESTAMPTZ,observed_at TIMESTAMPTZ NOT NULL,attribution TEXT,attribution_url TEXT,quality_score NUMERIC(4,3) CHECK(quality_score IS NULL OR quality_score BETWEEN 0 AND 1),created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),PRIMARY KEY(user_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS nexus_knowledge_observations_canonical_idx ON nexus_knowledge_observations(user_id,canonical_url) WHERE canonical_url IS NOT NULL;
CREATE TABLE IF NOT EXISTS nexus_knowledge_observation_sources(
 user_id TEXT NOT NULL,observation_id TEXT NOT NULL,provider TEXT NOT NULL,source_id TEXT,source_url TEXT,attribution TEXT,attribution_url TEXT,first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),PRIMARY KEY(user_id,observation_id,provider),FOREIGN KEY(user_id,observation_id) REFERENCES nexus_knowledge_observations(user_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS nexus_knowledge_observation_sources_provider_idx ON nexus_knowledge_observation_sources(user_id,provider,last_seen_at DESC);
CREATE INDEX IF NOT EXISTS nexus_knowledge_observations_recent_idx ON nexus_knowledge_observations(user_id,observed_at DESC);
CREATE TABLE IF NOT EXISTS nexus_knowledge_entities(
 user_id TEXT NOT NULL,id TEXT NOT NULL CHECK(length(id)=64),entity_type TEXT NOT NULL,name TEXT NOT NULL,normalized_name TEXT NOT NULL,aliases JSONB NOT NULL DEFAULT '[]'::jsonb,external_ids JSONB NOT NULL DEFAULT '{}'::jsonb,description TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),PRIMARY KEY(user_id,id),UNIQUE(user_id,entity_type,normalized_name)
);
CREATE INDEX IF NOT EXISTS nexus_knowledge_entities_name_idx ON nexus_knowledge_entities(user_id,normalized_name);
CREATE TABLE IF NOT EXISTS nexus_knowledge_relationships(
 user_id TEXT NOT NULL,id TEXT NOT NULL CHECK(length(id)=64),from_entity_id TEXT NOT NULL,to_entity_id TEXT NOT NULL,relationship_type TEXT NOT NULL,confidence NUMERIC(4,3) NOT NULL CHECK(confidence BETWEEN 0 AND 1),extracted_by TEXT NOT NULL DEFAULT 'unspecified',created_at TIMESTAMPTZ NOT NULL DEFAULT now(),PRIMARY KEY(user_id,id),CHECK(from_entity_id<>to_entity_id),FOREIGN KEY(user_id,from_entity_id) REFERENCES nexus_knowledge_entities(user_id,id) ON DELETE CASCADE,FOREIGN KEY(user_id,to_entity_id) REFERENCES nexus_knowledge_entities(user_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS nexus_knowledge_relationships_from_idx ON nexus_knowledge_relationships(user_id,from_entity_id);
CREATE INDEX IF NOT EXISTS nexus_knowledge_relationships_to_idx ON nexus_knowledge_relationships(user_id,to_entity_id);
CREATE TABLE IF NOT EXISTS nexus_knowledge_relationship_evidence(
 user_id TEXT NOT NULL,relationship_id TEXT NOT NULL,observation_id TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),PRIMARY KEY(user_id,relationship_id,observation_id),FOREIGN KEY(user_id,relationship_id) REFERENCES nexus_knowledge_relationships(user_id,id) ON DELETE CASCADE,FOREIGN KEY(user_id,observation_id) REFERENCES nexus_knowledge_observations(user_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS nexus_knowledge_evidence_observation_idx ON nexus_knowledge_relationship_evidence(user_id,observation_id);
