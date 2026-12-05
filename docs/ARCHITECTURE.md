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
