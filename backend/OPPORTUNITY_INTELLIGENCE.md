# NEXUS Opportunity Intelligence v2

This layer extends evidence-backed opportunity discovery with four cooperating mechanisms.

## 1. Opportunity DNA

`opportunity-dna.mjs` builds a stable, inspectable feature profile from domains, entities, recurring motifs, unmet needs, capabilities, audience, opportunity mechanics and economics. Weighted Jaccard comparison identifies structural analogies even when surface industries differ. Similarity is a retrieval/ranking hint, never proof that a business model transfers.

## 2. Causal hypothesis graph

`causal-hypothesis-engine.mjs` creates directed, time-ordered evidence links from earlier to later observations. It combines lexical overlap, shared entities/domains, explicit relation wording and source independence. Each edge is labelled as a hypothesis and carries provenance, temporal gap and confidence. Temporal order is not treated as causation; causalityProven remains false.

## 3. Opportunity lifecycle

`opportunity-lifecycle.mjs` estimates nascent, emerging, accelerating, maturing, mature, declining, dormant and revived states from evidence recency, active days, source count and signal momentum. The discovery service loads the previous persisted state by stable opportunity fingerprint. PostgreSQL upserts preserve the previous state in dimensions.lifecycle.previousState.

A transition is only as complete as the history available to the service. Missing historical snapshots are not fabricated.

## 4. Opportunity mutation

`opportunity-mutation.mjs` recombines qualified parent opportunities when they have distinct domains and share a transferable need/motif or complementary demand/capability evidence. It unions the parents' underlying evidence, validates the resulting candidate with the existing opportunity validator, and deliberately downgrades its confidence/score. Mutations are stored as kind=opportunity_mutation, subtype=cross_opportunity_recombination, status=emerging, with validated=false and actionable=false until separately verified.

## Orchestration and persistence

`opportunity-engine.mjs` executes the pipeline in this order:

1. Generate and validate evidence-backed candidates.
2. Build causal edges and attach relevant edges to opportunities.
3. Evaluate lifecycle state and build Opportunity DNA.
4. Generate bounded mutations from qualified parent opportunities.
5. Compare DNA profiles to find cross-sector structural analogies.
6. Persist the resulting intelligence in hypothesis.intelligence and lifecycle/summary features in dimensions.

The discovery service loads prior lifecycle snapshots before scoring and passes them to the engine. PostgreSQL continues to scope all persisted opportunities by user.

## Verification

Run the complete backend test suite with npm test, or the focused suite with npm run test:opportunity.

The synthetic tests cover DNA analogy, causal edge ordering and disclaimers, lifecycle transitions, mutation qualification, weak-signal discovery, and persistence of prior lifecycle state. Synthetic tests verify deterministic logic, not real-world causal truth, forecast accuracy, demand or profitability.

## Unified evidence model (foundation)

The canonical information model is defined in `information-model.mjs`: observations, entities and directed relationships have stable identities and normalized provenance. The knowledge repository stores tenant-scoped graph records while mirroring canonical public observations into the shared worker observation index. Graph relationships and entity mentions retain explicit observation evidence.

Opportunity records retain their existing JSON evidence snapshot for API compatibility. Migration `010_opportunity_evidence.sql` adds normalized, tenant-scoped foreign-key links from each opportunity to canonical worker observations. This makes evidence traceable and referentially valid without breaking existing consumers. Only UUID observation IDs that exist in `nexus_observations` become normalized links; synthetic or legacy identifiers remain in the compatibility snapshot and are not falsely linked.

The production API schema guard now requires this migration. The PostgreSQL integration smoke verifies that worker observations flow into discovery, that an opportunity is persisted, and that its normalized evidence links resolve to the original observation rows.
