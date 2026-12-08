# Railway Search API staged patch review

## Scope
Read-only review of Railway staged patch `24781685-b116-4dad-9259-96b59e0ad1d4`, inspected on 2026-12-07. No staged change was accepted, rejected, edited, or deployed.

The patch changes one large inline `deploy.startCommand` value. A line-level comparison found these behavioral changes:

| Area | Live source | Staged source | Assessment |
|---|---:|---:|---|
| Page-image fetch deadline | 2500 ms | 1500 ms | More aggressive timeout; not a root-cause fix |
| Daily AI budget cap | 1,250,000 units | 250,000 units | 5x lower; may disable intent/summaries earlier |
| Monthly AI budget cap | 6,000,000 units | 5,000,000 units | Lower cap |
| Intent AI timeout | 20,000 ms request / 6,000 ms fallback | 8,000 ms request / 2,000 ms fallback | More fallbacks; losing request is still not cancelled |
| Article summary timeout | 4,500 ms | 2,000 ms | More summary failures |
| Summary concurrency | batches of 3 | all page items at once | Higher simultaneous AI load and budget reservation pressure |
| Provider outer deadline | 5,000 ms | 3,000 ms | More silent provider drops |

## Decision
Do not accept this patch as a production fix. In particular, shortening the outer provider race still resolves timeout as an empty successful result, and does not abort the underlying fetch. Shortening the intent fallback still leaves the AI request running after fallback. Parallelizing all summaries increases concurrency without addressing cancellation or bounded load.

## Safer replacement now in the repository
- `backend/legacy-production-search-api.snapshot.ts` preserves the exact live inline source for forensic reference.
- `backend/production-search-api.ts` is the recovered migration candidate.
- `backend/search-api-runtime.mjs` provides a shared abortable deadline helper.
- `backend/search-api-runtime.test.mjs` tests deadline abort, caller cancellation, and successful completion.

The migration candidate propagates provider abort signals into Tavily, GDELT, Google News and Telegram requests; turns timeouts into explicit provider errors; records per-provider status, duration and result count; and keeps article-summary work in batches of three.

## Remaining gates
1. Run the backend and Android CI for the latest commit.
2. Add Bun-specific type/syntax and HTTP-level integration tests for the recovered Search API.
3. Verify response compatibility with the Telegram bot and web client.
4. Reconcile and remove the Railway staged patch only with explicit approval.
5. Deploy only after explicit production approval and a rollback plan.

No production service, environment variable, database, deployment, or staged patch was modified by this review.
