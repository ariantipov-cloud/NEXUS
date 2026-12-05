# NEXUS

NEXUS is a personal opportunity-discovery system. It learns a user's explicitly provided interests and active intentions, observes accessible sources, identifies relevant opportunities, explains why each finding matters, and provides a path to action.

## Product principles

- Discovery before generic search.
- Relevance before volume.
- Every discovery must preserve source provenance and explain its match to user context.
- AI enriches and evaluates retrieved evidence; it does not invent sources or replace retrieval.
- Free-first operation: paid providers are optional, explicit, budget-guarded enhancements.
- Honest coverage: no claim of universal access to the web, Telegram, or private communications.

## Engineering status

This repository has just been initialized. The existing engineering workspace and production baseline must be imported and reconciled before any deployment. Production Railway services must not be modified until the source is reproducible, tests pass, and rollback is available.

## Planned structure

- `backend/` — search, source adapters, discovery, API, persistence, and worker.
- `android/` — native Android client.
- `docs/` — product specification, architecture, audits, and operational runbooks.

## Immediate priorities

1. Import and verify the current engineering workspace.
2. Recover the authoritative deployed Search API source without encoding corruption.
3. Build a reproducible real-world search benchmark.
4. Integrate and compare providers behind explicit configuration and budget controls.
5. Implement persistent user context, matching, and scheduled discovery only after search quality is measurable.
