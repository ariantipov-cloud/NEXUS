ALTER TABLE nexus_knowledge_relationships
 ADD COLUMN IF NOT EXISTS direction TEXT NOT NULL DEFAULT 'directed'
 CHECK(direction IN ('directed','undirected')),
 ADD COLUMN IF NOT EXISTS valid_from TIMESTAMPTZ,
 ADD COLUMN IF NOT EXISTS valid_to TIMESTAMPTZ,
 ADD COLUMN IF NOT EXISTS source_domains JSONB NOT NULL DEFAULT '[]'::jsonb,
 ADD COLUMN IF NOT EXISTS claim_status TEXT NOT NULL DEFAULT 'association'
 CHECK(claim_status IN ('association','attributed_claim','hypothesis'));

DO $$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM pg_constraint
  WHERE conname='nexus_knowledge_relationships_valid_range_check'
 ) THEN
  ALTER TABLE nexus_knowledge_relationships
   ADD CONSTRAINT nexus_knowledge_relationships_valid_range_check
   CHECK(valid_from IS NULL OR valid_to IS NULL OR valid_to>=valid_from);
 END IF;
END $$;

CREATE INDEX IF NOT EXISTS nexus_knowledge_relationships_temporal_idx
 ON nexus_knowledge_relationships(user_id,valid_from,valid_to);
