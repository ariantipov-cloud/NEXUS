# NEXUS

NEXUS is a personal opportunity-discovery system. It learns a user's explicitly provided interests and active intentions, observes accessible sources, identifies relevant opportunities, explains why each finding matters, and provides a path to action.

## Product principles
- Discovery before generic search.
- Relevance before volume.
- Every discovery preserves source provenance, a stable observation identity, and its match to user context.
- AI enriches and evaluates retrieved evidence; it does not invent sources or replace retrieval.
- Free-first operation: paid providers are optional, explicit, and budget-guarded.
- Honest coverage: no claim of universal access to the web, Telegram, or private communications.

## Repository structure
- `backend/` — query planning, provider adapters, retrieval pipeline, deterministic personalization, canonical observation/entity/relationship model, tests, and backend package manifest.
- `docs/` — engineering status, architecture, and provider evaluation plan.
- `android/` — not yet imported; the available Android scaffold is currently retained in the engineering workspace archive pending a separate source/build audit.

## Current verified baseline
- Private GitHub repository with verified push access.
- Search core modules and regression tests have been committed.
- Historical consolidated local workspace: 122 automated tests passed before the latest repository-only additions; current GitHub CI is the authoritative check for committed code.
- Synthetic benchmark: 4 regression fixtures, 1.0 precision / 1.0 recall on those fixtures only. This is **not** a live-web quality metric.
- Provider adapters for Brave, Tavily, and Telegram exist in the workspace; live credentials, live responses, and production wiring remain unverified.

## Production safety
The committed source is a development baseline, not a replacement for the current Railway deployment. Do not deploy until the exact production source has been recovered losslessly, the full repository is reproducible, auth/configuration and migrations are reviewed, and rollback is prepared.

Paid provider spend, Railway plan upgrades, production migrations, and destructive production changes require explicit authorization.
