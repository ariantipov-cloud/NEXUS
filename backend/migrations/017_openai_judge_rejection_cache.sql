CREATE TABLE IF NOT EXISTS nexus_openai_judge_rejection_cache (
  user_id TEXT NOT NULL,
  evaluation_fingerprint CHAR(64) NOT NULL
    CHECK (evaluation_fingerprint ~ '^[a-f0-9]{64}$'),
  outcome TEXT NOT NULL DEFAULT 'rejected'
    CHECK (outcome = 'rejected'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, evaluation_fingerprint)
);
