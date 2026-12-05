# NEXUS engineering status — 2026-12-05

## Current baseline
- Consolidated source workspace: v30 engineering package.
- Backend contains search/discovery core, provider adapters, authenticated API handlers, PostgreSQL repositories, bounded worker, SQL migrations, and regression tests.
- Android contains a Kotlin/Jetpack Compose client scaffold with local demo data and an API client; production API authentication/synchronization is not connected.

## Verified locally (Node.js 22)
- `npm test`: 122 passed, 0 failed.
- `npm run check`: all top-level `.mjs` files syntax-checked individually.
- `npm run benchmark`: 4 synthetic fixtures, precision 1.0 / recall 1.0 on that fixture set only. This is not live-web relevance evidence.

## GitHub
- Private repository: `ariantipov-cloud/NEXUS`.
- Working branch: `engineering/verified-baseline`.
- GitHub Actions CI previously passed for the partial backend. Full workspace import and the new Android build job are pending.

## Production blockers
- Railway Search API source was not recovered in lossless form; a previous inline build failed with a Bun parser error. Do not overwrite production from lossy extraction.
- Tavily secret exists in Railway, but production source wiring is unverified.
- Worker endpoint and migrations are not deployed.
- Production database backups/PITR are not configured; no production migrations without a recovery plan.
- Android Gradle build and device tests are unverified.
- No Railway upgrade or paid provider spend without explicit authorization.

## Next gates
1. Import the complete, verified workspace to GitHub and run CI from a clean checkout.
2. Build the Android app in CI and resolve compile issues; keep demo mode explicit until authenticated API integration is deployed.
3. Recover trustworthy production Search API source and prepare staging deployment with rollback.
4. Build a manually labelled Russian/English live query corpus and evaluate Precision@5, Recall@K, freshness, location correctness, duplicates, failures, p95 latency, and cost per relevant result.
5. Only then plan a controlled pilot.
