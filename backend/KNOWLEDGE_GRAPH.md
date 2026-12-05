# Typed Knowledge Graph

## Stage 2: typed multi-layer relationships

The pure graph engine in `knowledge-graph-engine.mjs` composes six node layers:
observations, entities, events, needs, capabilities, and opportunities. Edge types
are allow-listed and directed by default. Every edge must resolve both endpoints
and cite one or more observation IDs already present in the graph. Invalid edges
are rejected rather than silently inventing nodes or provenance.

Each edge retains its own evidence IDs, source domains, confidence, temporal bounds,
direction, and claim status. Repeated logical edges merge evidence and retain the
highest observed confidence. A `caused_by_claim` edge is explicitly marked as an
attributed claim, not a proven causal fact.

`findEvidencePaths` performs bounded breadth-first traversal over simple paths.
It returns every hop, each hop's evidence, the union of evidence IDs, source-domain
count, and a conservative geometric-mean confidence. Cycles are prevented, maximum
depth is bounded to five, and the result is labeled as an association rather than
causation.

This module is intentionally storage-agnostic. The existing tenant-scoped entity
graph remains the persisted source of truth; this stage adds a deterministic,
testable composition layer without prematurely changing production schemas.
Persistence of additional edge layers and API exposure are separate integration
work and must not be represented as complete by this stage.
