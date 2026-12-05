# NEXUS backend workspace

Free-first discovery core with query planning, source adapters, deterministic filtering/ranking, optional AI enrichment, PostgreSQL repositories, authenticated API handlers, tenant-scoped knowledge persistence, evidence-validated optional graph extraction, and bounded worker modules.

## Requirements
- Node.js >=20
- PostgreSQL for integration/runtime use

## Commands
```bash
npm test
npm run check
npm run benchmark
```

## Current verification
- A prior consolidated local workspace run passed 122 tests; this number is not a claim about the current GitHub branch test count.
- The benchmark uses four synthetic fixtures only; it is not a live-web relevance score.
- Provider adapters are unit-tested with mocked fetch responses. Live credentials and live provider responses have not been verified.

## Modules
- `query-planner.mjs`: intent/query constraints and bounded query variants.
- `providers.mjs`: Brave, Tavily, and Telegram adapter orchestration.
- `pipeline.mjs`: retrieval, normalization, deterministic filters, optional AI reranking and fallback.
- `free-pipeline.mjs`: free-first/paid-budget policy.
- `ai-runtime.mjs`: structured intent understanding and candidate reranking.
- `postgres-repositories.mjs`: profile/intention/discovery persistence.\n- `postgres-knowledge-repository.mjs`: tenant-scoped observations, entities, evidence-backed relationships, and bounded graph reads.\n- `migrations/007_knowledge_graph.sql`: additive schema for the knowledge store.
- `server-app.mjs` and `api-v1-handler.mjs`: authenticated API composition.
- `railway-worker.mjs`: bounded worker implementation, not deployed.

## Deployment warning
This source tree is not the exact currently deployed Railway Search API. Do not deploy it as a replacement until production source reconciliation, build verification, auth configuration, migration review, and rollback preparation are complete.
