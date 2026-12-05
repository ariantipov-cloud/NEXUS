# NEXUS engineering status — 2026-12-05

## Repository and active branch
- Private repository: `ariantipov-cloud/NEXUS`.
- Active integration branch: `nexus/rebuild-search-core-2026-12-05`.
- Railway GitHub App is installed for the account; the worker service follows this branch.
- The complete backend module set from `engineering/verified-baseline` has been imported into this branch, including persistence, authentication, API handlers, provider control plane, knowledge extraction, and migrations.
- Branch-specific additions include the bounded Railway worker, Groq-assisted bridge discovery, strict source relevance judging, rotating interest-pair coverage, generic-interest filtering, a Node API bootstrap, backward-compatible internal search, and MTProto provider wiring.

## Automated verification
Latest clean GitHub Actions run:
- `npm test`: 117 passed, 0 failed.
- `npm run check`: passed for all backend .mjs files.
- `npm run benchmark`: passed.
- `npm run integration:smoke`: passed against an ephemeral PostgreSQL 16 service.

The PostgreSQL smoke test applies all seven migrations to a clean database with the legacy demo tables represented, boots the new API, checks health and auth boundaries, and performs a mocked GDELT-backed internal search through the legacy worker response contract. It does not modify production data or call paid providers.

The benchmark is synthetic regression coverage only. It is not evidence of live-web relevance, real-world precision, recall, or business value.

## Railway worker
- `nexus-worker` is connected to this branch and deployed successfully.
- Cron schedule: every 30 minutes.
- Uses PostgreSQL, the existing Search API internal endpoint, and a server-side Groq key reference.
- A post-filtering run processed five meaningful interests, skipped one generic label, planned six interest pairs, judged 17 candidates, accepted zero bridge candidates, saved 21 total records, and finished with no errors.
- Earlier run also completed without errors; bridge acceptance varies by source evidence. Zero accepted results are not treated as a success signal.
- Pair selection rotates across cycles instead of repeatedly scanning only the first six combinations.
- The worker is a bounded first implementation and still depends on the legacy Search API retrieval quality.

## Production Search API: do not replace yet
- The existing production Search API remains on its legacy embedded Bun implementation.
- Live logs have shown irrelevant results and location noise; its current scoring is primarily token overlap.
- The new Node API v2 bootstrap is in the branch and has passed an isolated PostgreSQL integration smoke test. It is not deployed as the production Search API.
- The new API can use the existing MTProto connector through `NEXUS_MTPROTO_URL` and `NEXUS_CONNECT_KEY`, plus the free GDELT adapter.
- The source recovered from Railway configuration is not a trustworthy lossless source of truth. Do not overwrite production from that extraction.
- The new API still needs a reviewed environment configuration and live provider relevance evaluation before rollout.

## Database and rollout safety
- Seven additive SQL migrations are imported and validated against an ephemeral PostgreSQL database, but have **not** been applied to production.
- Production database backups/PITR are not configured. Do not apply migrations until a recovery plan and an isolated staging database are available.
- No paid provider is enabled by default. Provider cost classifications and commercial-use terms must be verified before activation.
- Android Gradle build remains unverified.

## Next gates
1. Improve and benchmark bridge quality against a manually labelled Russian/English corpus, including local Nha Trang cases.
2. Evaluate the legacy Search API sources and replace token-overlap ranking with the imported deterministic and AI-assisted pipeline.
3. Prepare an isolated staging environment with a recoverable database and verify the new API against live GDELT and MTProto results.
4. Compare providers on Precision@5, Recall@K, freshness, location correctness, overlap, errors, p95 latency, and cost per relevant result.
5. Only then prepare a reviewed production rollout with rollback.
