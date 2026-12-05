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

## Latest repository verification
- Commit `11d96b3`: the provider stack now exposes and passes through the optional knowledge extractor and its budget estimate; end-to-end wiring test passed. GitHub Actions run 106 passed.

## Latest repository verification
- Commit `508c90b`: added a ready OpenAI-compatible structured knowledge-extraction adapter with request timeout, server-side auth header, JSON parsing, and unknown-cost default. CI run 103 passed.
- Commit `3e5b65b`: budget reservations are no longer released when a paid provider has already returned successfully but ledger settlement fails. This prevents a bookkeeping outage from silently freeing budget after a vendor charge. Regression coverage added for paid search, AI, and extraction. CI run 98 passed.

## Latest repository verification
- Commit `3e5b65b`: budget reservations are no longer released when a paid provider has already returned successfully but ledger settlement fails. This prevents a bookkeeping outage from silently freeing budget after a vendor charge. Regression coverage added for paid search, AI, and extraction. GitHub Actions run 98 passed.

## Latest repository verification
- Commit `d1f8f2e`: deterministic profile matching now scores distinct interest groups and rewards candidates that connect multiple interests; compound interests require meaningful multiword evidence. Fixed a mislabeled URL in the synthetic benchmark. GitHub Actions run 91 passed: syntax, regression tests, and benchmark; the four synthetic benchmark fixtures report precision 1.0 / recall 1.0 only on that fixture set.
- Commit `f1e05ca`: optional evidence-validated knowledge extraction, exact source quote checks for every extracted entity and relationship, strict type/confidence/ID validation, fail-safe observation-only persistence, and explicit budget reservation for metered extraction. GitHub Actions run 83 passed.

## Latest repository verification
- Commit `f1e05ca`: optional evidence-validated knowledge extraction, exact source quote checks for every extracted entity and relationship, strict type/confidence/ID validation, fail-safe observation-only persistence, and explicit budget reservation for metered extraction. GitHub Actions run 83 passed: syntax check, full regression suite, synthetic benchmark.
- The extraction adapter is deliberately opt-in and is not configured by default. Quote traceability is not semantic truth; real labelled evaluation remains required.

## Latest repository verification
- Commit `33b4c16`: knowledge persistence is wired into provider runtime; authenticated read endpoints and provider-runtime persistence/fallback tests pass in GitHub Actions.
- Commit `3cfdb91`: source provenance is retained per provider, canonical URLs deduplicate across providers, and alias-aware entity resolution refuses ambiguous matches; backend CI passed.
- Commit `d592e18`: backend syntax, regression tests, and synthetic benchmark passed in GitHub Actions (run 48).
- Commit `a1fe79a`: canonical observation/entity/relationship normalizers and tests; backend CI passed.
- Commit `b525a7d`: retrieval emits canonical observations and applies deterministic profile-interest/active-intention scoring before optional AI reranking; backend CI passed.
- Commit `7b189ce`: tenant-scoped knowledge repository, graph migration 007, persistence wiring, authenticated knowledge read endpoints, and API tests; backend CI passed.
- Budget settlement now records actual vendor charges even when they exceed the estimate and flags the reservation as over-budget. Migration `006_provider_budget_overrun_flag.sql` adds the flag for existing ledgers.

## Verification limits
- Canonical observations, entities, and evidence-backed relationships now have a tenant-scoped PostgreSQL repository and migration 007. Search runtime persists observations when the repository is configured and schema is applied. An optional evidence-validated extraction interface now exists. No extractor is configured by default; automatic extraction is not active until an operator wires an adapter and explicit cost policy. Entity resolution across new extracted aliases and graph-driven opportunity scoring remain future work.
- GitHub Actions passed after the backend API/auth/database modules and migrations were added. The later Android CI job and per-file syntax-check refinement have not yet been observed to pass.
- GitHub currently contains a partial import of the consolidated workspace; full original worker, persistence, Android source, and tests still need exact reconciliation rather than reconstruction from memory.
- Android Gradle build/device behavior is not yet verified.
- SQL migrations have not been applied to any database. Migration 007 must be applied before persistent knowledge endpoints work in an environment. Migration 002 references existing demo tables and is not a general clean-install migration.

## Production blockers
- Migration 007 has not been applied to Railway or any other live database. The new persistent knowledge endpoints require that schema before use.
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
