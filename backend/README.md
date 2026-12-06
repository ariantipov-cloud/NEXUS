# NEXUS backend workspace

Free-first discovery core with query planning, source adapters, deterministic filtering/ranking, optional AI enrichment, PostgreSQL repositories, authenticated API handlers, and bounded worker modules.

## Requirements
- Node.js >=20
- PostgreSQL for integration/runtime use

## Commands
```bash
npm test
npm run check
npm run benchmark
npm run benchmark:temporal
npm run benchmark:opportunities
npm run schema:audit
npm run schema:migration-audit
```

## Current verification
- Most recent completed full GitHub Actions run before the migration-readiness audit: 402 automated tests passed, 0 failed; syntax checks, core benchmark, temporal benchmark, opportunity benchmark and PostgreSQL integration smoke all passed. The migration-readiness audit changes are under a separate CI run and are not counted until that run completes.
- Added focused temporal intelligence, emerging trend, noise-control, ranking learner, service consent and engine integration tests; current branch CI is running.
- The temporal and opportunity benchmarks use synthetic regression fixtures only; they are not live-web relevance or commercial-viability scores.
- Provider adapters are unit-tested with mocked fetch responses. Live credentials and live provider responses have not been verified.

## Modules
- `query-planner.mjs`: intent/query constraints and bounded query variants.
- `providers.mjs`: Brave, Tavily, and Telegram adapter orchestration.
- `pipeline.mjs`: retrieval, canonical observation creation, deterministic filters, optional AI reranking and fallback.
- `evidence-normalization.mjs`: shared discovery evidence contract for URL canonicalization, publisher identity, normalized timestamps, bounded text and provenance.
- `evidence-normalization.test.mjs`: regression coverage for tracking-parameter cleanup, empty evidence rejection and publisher-level corroboration.
- `discovery-engine.mjs`: unified personalized discovery, cross-interest matching, evidence clustering, provenance-preserving deduplication, temporal chains, weak-signal detection, emerging-topic detection, forecast heuristics, false-positive controls, feedback-adaptive ranking, grounded explanations, and extension adapters.
- `temporal-intelligence.mjs`: event timelines, temporal spread/growth, independent-publisher corroboration, noise risk, bounded significance horizon, and consent-aware per-user feedback learning.
- `opportunity-gap-detector.mjs`, `cross-domain-discovery.mjs`, `opportunity-candidate-generator.mjs`: detect demand/capability/access/cost/integration gaps, cross-domain bridges, and demand-to-supply matches.\n- `opportunity-validation.mjs` and `opportunity-engine.mjs`: evidence-backed hypotheses, validation, weighted scoring, contradiction and competition risk, lifecycle state/history, next actions, and bounded per-user feedback preferences.\n- `migrations/009_opportunities.sql`: tenant-scoped opportunity snapshots and explicit opportunity feedback.
- `discovery-service.mjs`: authenticated profile/intent service; runs signal and opportunity discovery, persists opportunity snapshots, and records tenant-scoped opportunity feedback.
- `free-pipeline.mjs`: free-first/paid-budget policy.
- `ai-runtime.mjs`: structured intent understanding and candidate reranking.
- `postgres-repositories.mjs`: tenant-scoped persistence.
- `server-app.mjs` and `api-v1-handler.mjs`: authenticated API composition.
- `railway-worker.mjs`: bounded Railway worker; performs dedicated pairwise cross-interest retrieval in addition to reusing individual-interest results, and records per-pair retrieval diagnostics.
- Opportunity validation resolves publisher domains before provider labels so syndicated feeds are not treated as independent corroboration.

## Production schema reconciliation\n- `schema:audit` is a read-only inventory of required tables and columns.\n- `schema:migration-audit` is a read-only, migration-by-migration structural readiness report covering expected tables, columns, indexes, selected constraints and extensions. Its output explicitly says `structural-readiness-not-checksum-proof`; it does not prove full DDL equivalence and must never be used alone to baseline migration checksums.\n- The migration runner intentionally refuses to guess a baseline when managed tables exist without `nexus_schema_migrations`. Resolve drift with a reviewed, environment-specific reconciliation plan before any write.\n- Do not run `migrate:apply` against production until a restorable backup is verified, the full schema and data impact are reviewed, and an explicit release decision is made.\n\n## Verification boundary
Automated tests and synthetic benchmarks establish regression behavior only. They do not establish live-source precision, source independence beyond publisher-domain heuristics, or commercial value. The production Search API remains separate from this development branch.

## Deployment warning
This source tree is not the exact currently deployed Railway Search API. Do not deploy it as a replacement until production source reconciliation, build verification, auth configuration, migration review, and rollback preparation are complete.
