# NEXUS engineering status — 2026-12-05

## Repository
- Private repository: `ariantipov-cloud/NEXUS`.
- GitHub connector installation active for `ariantipov-cloud`.
- Verified permissions: admin, maintain, pull, push.
- Initial repository commit: `eb9f9fc056bc180ec0c9b56ef522eab8f38830b1`.

## Committed source
- Backend package manifest.
- Deterministic query planner and relevance constraints.
- Brave, Tavily, and Telegram provider adapters.
- AI-assisted retrieval pipeline and deterministic fallback.
- Free-first pipeline and provider cost policy.
- Free deterministic intelligence baseline.
- OpenAI-compatible optional AI runtime with strict output validation and budget-gated paid adapter contract.
- Provider and pipeline regression tests.
- Synthetic benchmark and engineering documentation.

This is a **partial import** of the consolidated engineering workspace. Remaining backend persistence/auth/API/worker modules, migrations, Android scaffold, and their tests still need to be imported and reconciled.

## Local verification
From the complete local engineering workspace:
- `node --test`: 122 tests passed, 0 failed.
- `npm run check`: passed.
- `npm run benchmark`: 4 synthetic fixtures, precision 1.0 / recall 1.0 on that fixture set only.

The benchmark is synthetic regression coverage, not live-web relevance evidence. Remote repository files have not yet been run as a clean checkout.

## Production baseline and restrictions
- Railway Search API source was not recovered in lossless form.
- A previous Railway source build failed with a Bun parser error. Do not overwrite production from lossy extraction.
- Railway has `TAVILY_API_KEY`, but production source wiring to Tavily is unverified.
- Worker endpoint and migrations are not deployed.
- Android Gradle build is unverified.
- Production database backups/PITR are not configured. Do not apply migrations without a recovery plan.
- No Railway upgrade or paid provider spend without explicit authorization.

## Next gates
1. Complete repository import and run all tests from a clean checkout.
2. Recover trustworthy production Search API source.
3. Build a manually labelled Russian/English live query corpus.
4. Compare providers on Precision@5, Recall@K, freshness, location correctness, overlap, errors, p95 latency, and cost per relevant result.
5. Only then prepare a reviewed staging integration and production rollout with rollback.
