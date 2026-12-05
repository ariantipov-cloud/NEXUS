# NEXUS architecture baseline

## Product definition
NEXUS is a personal opportunity-discovery system. It builds context from explicitly provided interests and active intentions, observes permitted sources, identifies relevant opportunities, explains each match, and offers a path to action.

## Product strategy: working free core, optional paid boosters
The first demonstrable MVP must work without paid APIs, subscriptions, or premium infrastructure. It may be modest in coverage or throughput, but it must complete the core user journey reliably enough to demonstrate and test:
1. Create or edit interests and active intentions.
2. Collect results from at least one permitted, usable source.
3. Normalize and deduplicate observations.
4. Rank relevant opportunities against user context.
5. Explain the match and retain source provenance.
6. Show a discovery feed and accept useful/not-relevant feedback.
7. Continue operating when optional services are absent or unavailable.

Paid services are upgrades, never foundations. They may improve speed, breadth, freshness, ranking quality, explanations, media enrichment, or scale. Examples include Brave Search, OpenAI models, image-generation services, paid data libraries, and cloud infrastructure. None is allowed to become a hidden hard dependency for the basic discovery loop.

## Capability tiers
### Baseline (free-first)
- At least one source adapter that can operate under verified free terms or another user-approved accessible source.
- Deterministic query planning, filters, normalization, canonicalization, deduplication, ranking, and explanations.
- Local or self-hosted processing where practical.
- A usable fallback when optional AI, search, image, or cloud providers are disabled, rate-limited, unavailable, or over budget.
- Explicit coverage and freshness limitations rather than fake completeness.

### Optional boosters
- Additional search providers such as Brave or other paid web indexes.
- Stronger OpenAI models for intent extraction, query expansion, grounded reranking, classification, and explanation.
- Image generation or image enrichment for presentation, never required to identify an opportunity.
- Paid datasets, libraries, storage, queues, compute, or cloud services to improve speed, scale, uptime, and coverage.

Each booster is an adapter behind a capability interface and a feature/configuration flag. It must have a timeout, bounded retries, error isolation, observable latency and cost, and a deterministic fallback. Paid requests require explicit enablement and budget reservation. A missing key, exhausted budget, or provider outage must not break the free path. No paid calls may happen silently.

## Core loop
Understand context → Observe sources → Interpret → Match → Select → Explain → Act → Learn.

## Logical components
- Android client: onboarding, context editing, discovery feed, detail, feedback, account controls.
- API: authenticated profile, intention, discovery, feedback, and action endpoints.
- Retrieval core: query planning, provider orchestration, normalization, canonicalization, deduplication, deterministic relevance filters, optional AI reranking.
- Source adapters: free/accessible web and official sources, optional paid search providers, Telegram integration only for permitted accessible sources, and future RSS/official APIs.
- PostgreSQL: user context, observations, candidate matches, feedback, retrieval runs, quotas, and audit records.
- Worker: bounded scheduled collection with leases, idempotency, retries, and backoff.
- AI layer: deterministic baseline plus optional models for intent extraction, query expansion, grounded classification/reranking, and explanations.
- Media enrichment: optional image search/generation, separate from retrieval and matching.

## Non-negotiable design constraints
- Search is an internal capability, not the product identity.
- The free baseline must complete a demonstrable end-to-end journey.
- Paid capabilities improve the baseline; they do not unlock basic product existence.
- AI cannot invent source evidence or replace retrieval.
- Deterministic fallback must preserve useful candidates when AI fails.
- Free mode excludes paid and unknown-cost providers.
- Paid calls require explicit configuration, visible capability state, and budget reservation.
- Provider outages must be isolated; partial results and provider errors must be visible.
- Every discovery preserves source URL, provider, timestamps, and match explanation.
- Location is used only when explicitly supplied/consented.
- Telegram coverage is limited to accessible sources; never claim universal coverage.
- Never classify a provider as free without verifying current quotas, commercial-use terms, and limits.

## Current implementation qualification
The workspace contains reusable modules for query planning, provider adapters, ranking, AI orchestration, PostgreSQL repositories, authentication, API handlers, and a worker. They are not yet connected as a verified end-to-end production deployment.

## Canonical information model (foundation)
The retrieval layer is not the final data model. New ingestion and analysis components should converge on three canonical object types:
- **Observation**: a source-backed information item with stable identity, normalized content, publication/observation timestamps, and provenance. Provider raw payloads are not persisted by the canonical normalizer.
- **Entity**: a type-scoped real-world or conceptual entity with a deterministic identity, normalized name, aliases, and optional external identifiers.
- **Relationship**: a directed, typed edge between two distinct entities. Every edge must cite one or more observation IDs as evidence and carries a bounded confidence value.

The pure normalizers live in `backend/information-model.mjs`. PostgreSQL persistence is implemented in `backend/postgres-knowledge-repository.mjs` and migration `007_knowledge_graph.sql`. Observation storage is tenant-scoped and idempotent; the same canonical URL is deduplicated across providers while each provider's provenance is retained separately. Entity and relationship records are also tenant-scoped. Relationships require existing endpoints and evidence observations owned by the same user. A relationship is not a fact merely because a model proposed it: it must retain evidence observation IDs for review.

### Retrieval-to-knowledge integration
The current search pipeline now emits canonical observation records alongside ranked candidates. Each returned candidate carries an `observationId`; the record retains source provenance and stable identity. Deterministic ranking also incorporates profile interests and active intentions before optional AI reranking. Profile matching preserves interest groups rather than flattening them into one bag of words: multiword interests require multiple matching terms, and candidates matching distinct interests receive a bounded cross-interest bonus with an explicit explanation. Search runtime now persists returned observations through the knowledge repository when the schema is installed. Authenticated read endpoints expose observation history, entity details, relationships, and bounded neighborhoods. An optional extraction adapter can now propose entities and relationships. Its output is untrusted until every entity and relationship cites an observation ID and exact quote containing the extracted names. Unknown IDs, missing quotes, unsupported types, self-links, and low-confidence relations are rejected. Extraction is disabled by default; only explicitly free adapters run without a durable budget reservation. If extraction fails or is not configured, observation persistence and discovery continue. Quote traceability does not prove semantic truth, so graph-driven opportunity scoring remains gated on labelled real-world evaluation.
