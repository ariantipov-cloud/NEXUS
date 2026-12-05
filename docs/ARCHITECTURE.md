# NEXUS architecture baseline

## Product definition
NEXUS is a personal opportunity-discovery system. It learns explicitly provided interests and active intentions, observes accessible sources, detects meaningful matches, explains why a finding matters, and offers a next action.

## Core loop
Understand context → Observe sources → Interpret → Match → Select → Explain → Act → Learn.

## Logical components
- Android client: onboarding, context editing, discovery feed, detail, feedback, account controls.
- API: authenticated profile, intention, discovery, feedback, and action endpoints.
- Retrieval core: query planning, provider orchestration, normalization, canonicalization, deduplication, deterministic relevance filters, optional AI reranking.
- Source adapters: web/news providers, Telegram integration, and future RSS/official APIs.
- PostgreSQL: user context, observations, candidate matches, feedback, retrieval runs, and quotas.
- Worker: bounded scheduled collection with leases, idempotency, retries, and backoff.
- AI layer: intent extraction, query expansion, grounded classification/reranking, and explanations.

## Non-negotiable design constraints
- Search is an internal capability, not the product identity.
- AI cannot invent source evidence or replace retrieval.
- Deterministic fallback must preserve useful candidates when AI fails.
- Free-first mode must exclude paid and unknown-cost providers.
- Paid calls require explicit configuration and budget reservation.
- Provider outages must be isolated; partial results and provider errors must be visible.
- Every discovery preserves source URL, provider, timestamps, and match explanation.
- Location is used only when explicitly supplied/consented.
- Telegram coverage is limited to accessible sources; never claim universal coverage.

## Current implementation qualification
The workspace contains reusable modules for query planning, provider adapters, ranking, AI orchestration, PostgreSQL repositories, authentication, API handlers, and a worker. They are not yet connected as a verified end-to-end production deployment.


## Unified discovery engine (development branch)
The new `backend/discovery-engine.mjs` composes retrieval candidates into user-facing discoveries:
1. Optional enrichers add only grounded metadata and are isolated per candidate on failure.
2. Canonical URL and content identity collapse exact duplicates while retaining alternate-source provenance.
3. A lightweight evidence graph clusters related observations using lexical overlap, shared entities, place and temporal proximity.
4. Personal matching evaluates active intentions, interests, exclusions and cross-interest synergy.
5. A transparent score vector separates relevance, synergy, freshness, source diversity, novelty, actionability, confidence and negative feedback.
6. Explanations cite the matched profile signals, source diversity and grouped evidence.
7. The feed is sorted by composite score; custom scorers and enrichers are optional extension points.

The engine is deterministic and dependency-free. It does not fetch sources, infer facts without evidence, or replace the retrieval pipeline. Thresholds are conservative defaults and require evaluation on manually labelled Russian/English live examples before production use. This module is not yet wired into the deployed API or Railway worker.


## Knowledge-graph bridge discovery
Entity mentions now retain the observation IDs that support them. Migration `008_knowledge_entity_evidence.sql` stores those tenant-scoped links separately from entity identity. The knowledge repository exposes a bounded `listGraph` snapshot, and the discovery service passes that graph into the engine. The engine can therefore connect two otherwise unrelated observations when a validated relationship links entities mentioned by each observation. The resulting discovery carries the relationship type, confidence and evidence observation IDs. Graph edges can also establish a cross-interest match when their two endpoints correspond to distinct user interests, even if the candidate text itself contains neither interest phrase. Location and timestamp proximity alone never establish a cluster. This is a candidate-generation signal, not proof that the underlying relationship is true; extraction still requires exact source quotes and confidence validation.


## Domain-neutral evidence and opportunity linking

The semantic core uses open-vocabulary entity types and relationship predicates rather than a fixed list of industries or topic aliases. A domain label by itself is not evidence of a relationship. Demand/supply and cross-domain candidates require either a verified knowledge-graph edge, a shared explicitly extracted entity, or multiple specific terms supported by both source observations. Partial interest matches remain relevance signals and cannot be promoted to cross-interest synergy.

The Worker can optionally run bounded, quote-validated knowledge extraction and persist tenant-scoped entities and relationships. It is disabled by default, requires an explicit server-side feature flag, API key and durable per-user budget configuration, and checks for the complete graph schema before writing. Ordinary free-first ingestion does not invent entities or silently call an unknown-cost model.

## Temporal intelligence and adaptive ranking
The discovery engine now builds an event timeline for each evidence cluster, measures independent source coverage and temporal spread, detects emerging topic terms across multiple dates, and estimates trend strength and a bounded 7/14/30-day significance horizon. These are transparent heuristics with explicit confidence and noise-risk fields, not causal claims or calibrated probabilities. Emerging-trend eligibility requires at least three dated observations, two independent providers, activity on multiple dates, sufficient trend strength, and noise risk below the configured ceiling.

Weak signals contribute to a discovery only when corroboration and temporal structure support them. Repeated reports from one provider are penalized; future-dated observations are excluded from temporal scoring. The feed exposes the timeline, candidate emerging topics, forecast horizon, confidence, impact estimate and false-positive flags.

Explicit user feedback is now read per tenant and used to learn smoothed per-user preferences for explanation features and source providers. The learner is bounded, conservative, and only runs when `privacy.allowProfileLearning` is enabled. The feedback history is not used to train a global model. When learning is disabled, the service does not read feedback for ranking. This remains a lightweight online preference model, not a neural model or a validated predictive system.


## Opportunity detection engine (development branch)

Trend intelligence is an upstream signal source rather than the final product output. The opportunity pipeline generates candidates from demand, capability, access, cost, integration and manual-work signals; detects gaps between demand and available supply; finds cross-domain bridges; matches demand to capabilities; and creates structured hypotheses with assumptions and counter-hypotheses.

Validation scores demand (20%), gap (15%), feasibility (15%), timing (15%), cross-domain fit (10%), monetization potential (10%) and evidence quality (15%), while separately exposing source support, evidence coverage, contradiction count, competitive pressure and risk. Timing combines observation freshness with temporal trend/forecast signals from the Temporal Intelligence layer. Each opportunity receives a lifecycle state (detected, emerging, validated, actionable, developing, expired, invalidated) and concrete next validation actions. This scoring is heuristic, not proof of market demand, causality, market size or profitability.

Migration 009 stores tenant-scoped opportunity snapshots and feedback. The authenticated discovery API returns opportunities alongside signal discoveries, exposes tenant-scoped lifecycle history at GET /api/v1/opportunities, and accepts feedback at POST /api/v1/opportunities/{id}/feedback. Personal opportunity preference learning is disabled when profile learning consent is off. Source independence remains approximated by provider identity; syndicated publishers can still inflate apparent corroboration. This development-branch implementation is not a production rollout.


## Web demo client
- A dependency-free responsive PWA shell lives in `backend/public` and is served by the Node API on the same origin.
- The client supports authenticated context/profile editing, discovery and opportunity feeds, manual search, and explicit feedback. Access tokens are kept in session storage only and never written into the repository or service-worker cache.
- The service worker caches only static shell assets and bypasses API responses. The static server uses a strict asset allowlist, same-origin Content Security Policy, and no-store behavior for the HTML shell.
- The PWA is a development-branch demo client. It requires the new Node API and a valid user JWT; it is not available from the currently deployed legacy Search API until a controlled API rollout.


## Worker-to-opportunity evidence path
- The Worker continues writing its legacy per-user demo discoveries, and when migration 001's shared nexus_observations table exists it also upserts normalized public evidence into that shared corpus.
- The shared record retains canonical URL, provider/source identity, publication time, publisher domain, normalized text tags and inferred broad domains. This gives the authenticated discovery pipeline evidence that the Worker previously stored only in the legacy table.
- Schema detection is deliberately fail-safe: on databases where the new observation schema has not been applied, the Worker continues its legacy run and reports that core ingestion is unavailable rather than crashing. A controlled API/DB rollout is still required before the new discovery client can use this path in production.
- Russian and English retrieval tokens now receive deterministic light stemming for case, number and common suffix variants. It improves lexical recall but does not replace semantic validation; the bridge fallback still requires evidence from both interests.
- Opportunity hypotheses now expose recurring motifs, observation count, independent publisher count and source-linked evidence. The CI integration smoke exercises Worker ingestion through PostgreSQL, DiscoveryService, opportunity persistence and feedback.
