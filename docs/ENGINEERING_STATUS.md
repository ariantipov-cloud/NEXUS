# NEXUS engineering status — 2026-12-05

## Product direction
The first demonstrable MVP must work on a free-first baseline. Paid search, advanced OpenAI models, image generation, paid libraries, and premium cloud services are optional boosters for quality, speed, coverage, uptime, and scale. They are never required for the core user journey and must never be called silently.

## Current branch
- Private repository: `ariantipov-cloud/NEXUS`.
- Active work branch: `engineering/verified-baseline`.
- Core architecture and provider contract updated to formalize free baseline plus optional paid boosters.
- GitHub Actions workflow checks backend syntax, regression tests, and the synthetic benchmark. Android build is not part of the current workflow.

## Verified local workspace (Node.js 22)
- `npm test`: 122 passed, 0 failed.
- `npm run check`: passed.
- `npm run benchmark`: 4 synthetic fixtures, precision 1.0 / recall 1.0 on those fixtures only. This is not live-web relevance evidence.

## Work committed on the branch
- Search planning, provider adapters, matching, AI fallback and regression tests.
- Authenticated API handler plus HS256 and JWKS token verifiers.
- PostgreSQL repositories, rate limiter, server composition, and additive SQL migrations.
- CI workflow and updated architecture/provider contracts.

## Latest repository verification\n- Commit `d592e18`: backend syntax, regression tests, and synthetic benchmark passed in GitHub Actions (run 48).\n- Commit `a1fe79a`: canonical observation/entity/relationship normalizers and tests; backend CI passed.\n- Commit `b525a7d`: retrieval now emits canonical observations and applies deterministic profile-interest/active-intention scoring before optional AI reranking; backend CI passed.\n- Budget settlement now records actual vendor charges even when they exceed the estimate and flags the reservation as over-budget. Migration `006_provider_budget_overrun_flag.sql` adds the flag for existing ledgers.\n\n## Verification limits\n- The information model is currently a validated in-code contract. Persistent observation storage, entity resolution, relationship extraction, and graph traversal are not implemented yet.\n- GitHub Actions passed after the backend API/auth/database modules and migrations were added. The later Android CI job and per-file syntax-check refinement have not yet been observed to pass.
- GitHub currently contains a partial import of the consolidated workspace; full original worker, persistence, Android source, and tests still need exact reconciliation rather than reconstruction from memory.
- Android Gradle build/device behavior is not yet verified.
- SQL migrations have not been applied to any database. Migration 002 references existing demo tables and is not a general clean-install migration.

## Production blockers
- Railway Search API source was not recovered in lossless form; a previous inline build failed with a Bun parser error. Do not overwrite production from lossy extraction.
- Tavily secret exists in Railway, but production source wiring is unverified.
- Worker endpoint and migrations are not deployed.
- Production database backups/PITR are not configured; no production migrations without a recovery plan.
- No Railway upgrade or paid provider spend without explicit authorization.

## Next gates
1. Import/reconcile the exact complete workspace from source archives; do not treat reconstructed files as source-of-truth.
2. Observe the updated CI including Android build and fix actual failures.
3. Validate the free-first end-to-end path with at least one source and a real labelled Russian/English query corpus.
4. Recover trustworthy production Search API source and prepare staging with rollback.
5. Only then plan a controlled pilot.
