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

Relationship metadata is persisted in the tenant-scoped PostgreSQL knowledge graph.
Migration `011_knowledge_relationship_metadata.sql` adds direction, temporal validity,
source domains, and claim status to existing evidence-backed relationships. The
repository normalizes, writes, and hydrates these fields while retaining the existing
composite tenant keys and per-observation evidence links.

Observation-to-entity evidence links are traversable in both directions, allowing
independent observations to meet at a shared entity. The integration smoke test now
loads the persisted tenant graph, composes it into the typed graph, and verifies a
real evidence-backed path from an observation to an entity.

The six-layer composition engine remains storage-agnostic: event, need, capability,
and opportunity nodes can be composed from persisted domain records without forcing
those concepts into a premature database redesign. The next integration step is to
connect this composition layer to discovery ranking and expose bounded graph paths
through the authenticated API.
