ALTER TABLE nexus_feedback DROP CONSTRAINT IF EXISTS nexus_feedback_feedback_type_check;
ALTER TABLE nexus_feedback ADD CONSTRAINT nexus_feedback_feedback_type_check
 CHECK(feedback_type IN ('useful','not_relevant','already_seen','outdated','opened','hide_source','save','dismiss'));
