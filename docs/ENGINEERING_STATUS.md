# NEXUS engineering status — 2026-12-05

## Repository
- Private repository: `ariantipov-cloud/NEXUS`.
- GitHub connector installation active; push permission verified.
- Working branch: `engineering/verified-baseline`.
- Backend CI workflow added on the working branch: syntax check, regression tests, and synthetic benchmark on pushes and pull requests.

## Verified local workspace
The consolidated local workspace at `/mnt/data/NEXUS_WORKSPACE` contains the complete v30 engineering baseline, including backend API/auth, persistence, worker, SQL migrations, Android client scaffold, documentation, and tests.

Executed locally with Node.js 22:
- `npm test`: **122 passed, 0 failed**.
- `npm run check`: passed.
- `npm run benchmark`: 4 synthetic fixtures, precision 1.0 / recall 1.0 on that fixture set only.

The benchmark is synthetic regression coverage, not live-web relevance evidence. Android Gradle build has not yet been verified.

## GitHub import status
The GitHub repository currently contains a **partial import** of the consolidated workspace. Persistence/auth/API/worker modules, migrations, Android scaffold, and their tests still need to be reconciled and imported. GitHub Actions has now passed on a clean checkout of the currently committed partial backend: syntax check, regression tests, and synthetic benchmark. This does not validate the files that have not yet been imported.

## Production baseline and restrictions
- Railway Search API source was not recovered in lossless form.
- A previous Railway source build failed with a Bun parser error. Do not overwrite production from lossy extraction.
- Railway has `TAVILY_API_KEY`, but production source wiring to Tavily is unverified.
- Worker endpoint and migrations are not deployed.
- Production database backups/PITR are not configured. Do not apply migrations without a recovery plan.
- No Railway upgrade or paid provider spend without explicit authorization.

## Next engineering gates
1. Reconcile and import the full verified workspace into GitHub.
2. Run CI against the clean GitHub checkout and fix any differences.
3. Recover trustworthy production Search API source without using lossy extraction.
4. Build a manually labelled Russian/English live query corpus.
5. Compare providers on Precision@5, Recall@K, freshness, location correctness, overlap, errors, p95 latency, and cost per relevant result.
6. Only then prepare a reviewed staging integration and production rollout with rollback.
