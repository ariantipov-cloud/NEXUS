# NEXUS engineering status — 2026-12-05

## Repository and active branch
- Private repository: `ariantipov-cloud/NEXUS`.
- Active integration branch: `nexus/rebuild-search-core-2026-12-05`.
- Railway GitHub App is installed for the account; the worker service follows this branch.
- The complete backend module set from `engineering/verified-baseline` has been imported into this branch, including persistence, authentication, API handlers, provider control plane, knowledge extraction, and migrations.
- Branch-specific additions include the bounded Railway worker, Groq-assisted bridge discovery, strict source relevance judging, rotating interest-pair coverage, generic-interest filtering, and CI.

## Automated verification
Latest clean GitHub Actions run:
- `npm test`: 113 passed, 0 failed.
- `npm run check`: passed for all backend .mjs files.
- `npm run benchmark`: passed.

The benchmark is synthetic regression coverage only. It is not evidence of live-web relevance, real-world precision, recall, or business value.

## Railway worker
- `nexus-worker` is connected to this branch and deployed successfully.
- Cron schedule: every 30 minutes.
- Uses PostgreSQL, the existing Search API internal endpoint, and a server-side Groq key reference.
- A verified AI-bridge cycle processed six interest pairs, judged eight source candidates, accepted one bridge result, and saved 21 records in total during that run.
- Pair selection rotates across cycles instead of repeatedly scanning only the first six combinations.
- Generic labels such as “Новости” are now excluded from search-interest processing; the latest deployment contains this fix. A post-fix cron verification is in progress.
- The worker is a bounded first implementation, not proof that discovery quality is solved. It still depends on the legacy Search API retrieval quality.

## Production Search API: do not replace yet
- The existing production Search API remains on its legacy embedded Bun implementation.
- Live logs have shown irrelevant results and location noise; its current scoring is primarily token overlap.
- The new retrieval core, provider runtime, and API composition are present in the branch but are not yet wired as a verified replacement for the production API.
- The source recovered from Railway configuration is not a trustworthy lossless source of truth. Do not overwrite production from that extraction.
- The current branch's new API requires the imported PostgreSQL schema and a verified auth/provider configuration.

## Database and rollout safety
- Seven additive SQL migrations are imported but have **not** been applied to production.
- Production database backups/PITR are not configured. Do not apply migrations until a recovery plan and staging database are available.
- No paid provider is enabled by default. Provider cost classifications and commercial-use terms must be verified before activation.
- Android Gradle build remains unverified.

## Next gates
1. Confirm the post-fix worker run completes without the generic-interest HTTP 400 and inspect saved bridge quality.
2. Create an isolated staging database/environment and validate migrations there.
3. Add a Node server bootstrap that composes the imported API, auth, provider stack, and backward-compatible internal search route.
4. Build a manually labelled Russian/English live query corpus, including Nha Trang/locality cases and multi-interest bridge cases.
5. Compare live providers on Precision@5, Recall@K, freshness, location correctness, overlap, errors, p95 latency, and cost per relevant result.
6. Only then prepare a reviewed production rollout with rollback.
