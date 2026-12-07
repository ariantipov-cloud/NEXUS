# Production retrieval audit — 2026-12-07

## Scope and safety

Read-only inspection of Railway production service configuration and recent runtime logs. No production settings, variables, source, deployments, or database state were changed.

The production Search API and MTProto services use inline Bun source encoded in Railway `startCommand`, not the Node retrieval adapters in this repository. The live Search API source has now been preserved verbatim in [`backend/legacy-production-search-api.snapshot.ts`](./legacy-production-search-api.snapshot.ts) as a read-only migration baseline. It is not wired into any build or deployment. The Node provider control plane is therefore not the production implementation. Railway Search API currently has a pre-existing staged patch with four changes; it was left untouched.

## Confirmed production observations

### Search API

Recent runtime logs show:
- Repeated AI article-summary timeouts (`TimeoutError: The operation timed out.`).
- GDELT collector timeouts.
- Search requests that sometimes return ten collected/unique candidates, while GDELT errors are recorded.
- Worker-side calls to Search API have returned HTTP 502 `Application failed to respond`.

The inline Search API implementation has the following measurable behavior:
1. Provider collectors are raced against a 3,000 ms timer that resolves to an empty array.
2. The provider's own HTTP timeout is 4,500 ms.
3. The 3-second race does not abort the collector's underlying request.
4. A provider that loses the race is treated as fulfilled with zero results, not as a timeout/error. It is therefore counted in `providerCount` as successful.
5. AI intent understanding has an 8-second request timeout but is raced against a 2-second fallback. The losing AI request is not cancelled by the race.
6. Article summaries have a 2-second timeout and are requested concurrently for the first page. Failures return `summary: null` and `summaryBasis: "unavailable"`; they are not verified summaries.

Consequences:
- Provider timeout/error metrics under-report failures.
- Timed-out collectors can continue consuming sockets/resources after the search has moved on.
- A fallback intent can be used while the AI request continues in the background.
- Summary latency can materially extend first-page response time; logs confirm repeated failures.
- The 3-second orchestration deadline is shorter than the provider's own 4.5-second timeout, so GDELT can be silently dropped by the outer race.

### Telegram MTProto

The inline service source creates a new Telegram client per operation with:
- `connectionRetries: 5`
- `requestRetries: 5`
- `retryDelay: 1500`
- `autoReconnect: false`

It explicitly connects before use and disconnects in `finally`. Production logs repeatedly show:
`help.getConfig failed, retrying in 60s: Cannot send requests while disconnected. Please connect first.`

This establishes a connection-lifecycle/retry interaction, but does not yet prove whether the initiating cause is concurrent client shutdown, an internal background retry, Telegram transport instability, or a library defect. Do not change reconnect settings blindly.

### Railway state

The Search API service is live with a staged patch containing four changes to its inline source. The patch was not accepted or modified. The MTProto service is live. The worker is configured as a scheduled service and its recent run logs include HTTP 502 failures from Search API.

## Required remediation design before any production change

1. Replace the provider `Promise.race` empty-array timeout with an abortable deadline. Pass the abort signal into each collector and fetch; classify timeout separately from a valid empty result.
2. Make the orchestration deadline greater than or equal to the provider's own timeout, with a small cleanup margin, or give each provider an explicit independent budget.
3. Record per-provider `status`, `durationMs`, `resultCount`, and structured `errorCode`; compute `providerCount` from successful providers only.
4. Cancel the intent request when the fallback deadline wins, or remove the competing deadline and use one explicit end-to-end budget. Do not leave paid model calls running after their result is discarded.
5. Keep summaries optional and bounded. Return source excerpt immediately; summarize asynchronously or use a single bounded batch. Preserve `summaryBasis: unavailable` on failure.
6. Investigate MTProto client's disconnect/retry lifecycle with a minimal reproducible test. Ensure one owner controls connect/use/disconnect and no delayed request can use a closed client.
7. Add production-like tests for overlapping Telegram requests, disconnect during `help.getConfig`, provider abort propagation, partial success, and response deadline behavior.
8. Recover the inline Bun source into a version-controlled source file before migration. Do not hand-edit an opaque base64 command as a substitute for source control.

## Non-goals

- No production deploy, service restart, environment-variable change, database migration, or staged-patch acceptance was performed.
- No claim is made that the Node provider adapters have fixed the legacy production Search API.


## MTProto source-level lifecycle review — 2026-12-07

The live inline MTProto source was recovered verbatim to `backend/legacy-mtproto-service.snapshot.ts`. The snapshot is read-only and is not wired into the build or deployment.

Confirmed control flow:
1. `makeClient()` constructs a fresh `TelegramClient` for each operation, calls `connect()`, and returns it.
2. Public Telegram search requests are serialized through `searchQueue`, but the queue covers only search operations.
3. `searchTelegramQueries()` creates a client, performs authorization and search calls, and disconnects that client in `finally`.
4. `/auth/start` and `/auth/complete` create and disconnect their own clients outside the search queue. They can therefore overlap a queued search.
5. The client is configured with `connectionRetries: 5`, `requestRetries: 5`, `retryDelay: 1500`, `autoReconnect: false`, and `useWSS: false`.

This narrows the investigation but does not prove the exact source of the repeated `help.getConfig` warnings. Two plausible lifecycle triggers remain: (a) teleproto's internal retry/config task outliving a client operation and running after the explicit disconnect, and (b) authentication endpoints creating/disconnecting clients concurrently with search. The warning text alone cannot distinguish them.

Safe next diagnostic step: build an isolated lifecycle harness with a mocked TelegramClient that records construct/connect/invoke/disconnect and simulates delayed background `help.getConfig` retries. Cover concurrent search plus auth, sequential searches, disconnect during a delayed retry, and failed connect. Do not change reconnect/retry settings or introduce a shared persistent client until the harness and a library-level reproduction identify ownership semantics. No production source or settings were changed.


## MTProto concurrency diagnostic — 2026-12-07

The source review confirms a concrete concurrency gap, though not yet the cause of the disconnected help.getConfig warnings:

- Search requests are serialized by searchQueue.
- /auth/start and /auth/complete bypass that queue and each create/disconnect their own Telegram client.
- Therefore an authentication request can overlap a search request, creating two independent Telegram clients in one process. This is a verified property of the source, not proof that it causes the observed warning.
- Each client is explicitly disconnected after its handler. A library-owned delayed retry/config task may outlive that lifetime; the snapshot does not expose enough of teleproto internals to prove or disprove this.

### Next safe implementation step

Before changing production behavior, extract a single process-wide exclusive-operation gate for all MTProto client lifecycles (search and authentication), then test it with a mocked client. Keep one client per operation for now; do not introduce a persistent shared client, alter retry settings, or disable config retries without a reproduction. A successful test would establish that our handlers no longer overlap, but would not by itself prove the library's background retry lifecycle is fixed.

### Required acceptance evidence

1. Two searches execute sequentially.
2. Search and auth-start execute sequentially.
3. Search and auth-complete execute sequentially.
4. A failed operation releases the gate for the next operation.
5. A delayed mock background retry after disconnect is detected as a separate library-lifecycle failure, not misreported as handler overlap.

No production service, deployment, database, variable, or staged Railway patch was changed.

## MTProto library lifecycle finding — 2026-12-07 (corrected)

The production source recovered directly from Railway confirms that all three current routes create a client and call client.disconnect() in finally: search, /auth/start and /auth/complete. Search has a process-local queue, but both authentication routes bypass it. The Railway service currently has one replica.

The public teleproto v1.234.0 API documentation confirms that TelegramClient exposes both disconnect() and destroy(). It describes destroy() as disconnecting all senders and removing handlers, while disconnect() preserves handlers. That distinction supports using destroy() for short-lived clients that are discarded after one request. However, the documentation alone does not prove that a delayed config timer is the cause of the production warning.

Important counter-evidence: the published teleproto v1.224.2 release notes say it fixed disconnect() returning before the underlying TCP socket was actually closed, which had caused overlapping reconnect cycles. They also mention fixes to pending update buffers and state surviving disconnects. The exact teleproto version resolved by the live Railway Bun image is still unknown. Therefore the earlier assertion that the current upstream disconnect() definitely leaves _configTimer active is withdrawn until the exact installed version's source is inspected. The repeated help.getConfig warning remains consistent with a lifecycle race, but the precise mechanism is not yet established.

The Railway service is running from image ghcr.io/railwayapp/function-bun:1.4.4 and its inline production source imports teleproto. The exact installed teleproto version and Bun compatibility for that version remain unverified.

### Candidate remediation completed (not deployed)

1. A single process-local exclusive-operation gate now covers search, /auth/start and /auth/complete.
2. Candidate clients are fully destroyed with client.destroy() after every operation.
3. A failed connect triggers destroy() cleanup while preserving the original connection error.
4. The candidate fails closed before connecting if destroy() is unavailable; it will not silently fall back to disconnect().
5. /auth/complete reads pending auth state only after entering the gate, preventing stale state from racing with /auth/start.
6. Tests cover gate ordering, failed-operation release, client cleanup, unsupported destroy(), route-level lifecycle contracts, and safe runtime diagnostics. The candidate logs the loaded teleproto version and Bun/Node versions without logging secrets, so the exact package/runtime can be established after an approved rollout.

Backend CI and retrieval-core CI passed on the latest verified candidate revision. This is test evidence for the candidate, not a live production fix.

### Remaining proof required before deployment

- Identify the exact teleproto package version used by the running Bun image and inspect that version's disconnect()/destroy() implementation.
- Build an isolated fake-timer/library harness to determine whether a delayed config retry survives disconnect() and is cleared by destroy().
- Reproduce the production warning under the exact runtime/package combination, then verify whether destroy() removes it.
- Test supported Node runtime compatibility separately; do not switch runtime based only on documentation.
- Keep the candidate undeployed until the above evidence is collected and explicit production approval is given.

## Search API candidate hardening — 2026-12-07

The latest candidate revision is `fdc244a3f463a9b5288b1ccbfa5ab2c5eca3bc11`. This remains branch-only and is not deployed to Railway.

Additional source-level safeguards now covered by tests:

1. **Language-aware local discovery.** General searches retain the requested-language filter. Local events, classifieds, and location-scoped discovery preserve cross-language listings and apply a bounded 0.12 score penalty only when more than 78% of letters are in the other language. This avoids discarding potentially useful local listings merely because the listing is written in English.
2. **Telegram source identity.** Source keys prefer channel username, then stable channel/peer ID, then normalized URL path. The implementation handles stable `/c/<id>` and `/s/<channel>` paths and no longer groups unrelated channels under the shared `t.me` host.
3. **Image-fetching safety.** Arbitrary page-image/OG-image scraping remains disabled. Only image URLs supplied directly by trusted provider data can be retained. This avoids introducing arbitrary URL fetches, redirect handling, DNS rebinding, and SSRF exposure into the search path.
4. **Paid-AI reservation recovery.** Stale reservations older than 15 minutes are reconciled conservatively before new reservations and during schema initialization. When both usage-period rows can be updated, the reservation is settled at its estimated amount rather than released as free. Row locking and conditional state updates make the reconciliation safe against concurrent workers and repeat execution. This protects budget accounting but may conservatively count an uncertain request as spent.
5. **Search response integrity.** Provider success count is derived from successful provider runs, not the number of configured providers. Timeouts/errors are represented explicitly. Article summaries remain opt-in and bounded to one batch of at most three items; default search and pagination responses do not wait for paid summaries.
6. **Legacy Telegram payload compatibility.** Candidate normalization accepts the known legacy URL, body, publication-date, channel-username, and channel-ID field variants, preserving compatibility with the recovered production payload shape.

### Verification on the candidate revision

- Commit: `fdc244a3f463a9b5288b1ccbfa5ab2c5eca3bc11`
- Backend CI run `47739269171`: completed successfully; 437 tests passed, 0 failed; syntax check, Bun build, deterministic benchmarks, and PostgreSQL/API integration smoke passed.
- Retrieval Core CI run `47739269089`: completed successfully.
- The source contract tests explicitly cover the language penalty, Telegram identity, disabled arbitrary page scraping, stale paid-AI reconciliation, provider success accounting, summary bounds, and legacy payload compatibility.

### Remaining acceptance gaps

- No authenticated live Search API benchmark has been captured. The capture harness is ready, but the internal token is not available to this development session. No live precision, recall, freshness, or latency metrics are claimed.
- Production still runs the separately recovered inline Bun implementation. Passing CI for the repository candidate does not change or verify that live implementation.
- Worker 502s and MTProto lifecycle warnings still require production-level stability evidence.
- The candidate has not been deployed, and no Railway production settings, staged patch, services, variables, or database state have been changed.

## Follow-up review: atomic budget reconciliation and CI environment failure — 2026-12-07

A deeper review of the stale paid-AI reservation CTE found an edge case: if one usage-period row existed but the other was missing, the earlier query could update one period while leaving the reservation in `reserved` state. A later retry could then charge that first period twice.

The candidate now filters stale reservations up front so that **both** daily and monthly usage rows must exist before either usage row is updated. This prevents a partial one-period reconciliation. The source-contract test now asserts both prerequisites in addition to row locking, conservative settlement, and repeat-safe state transition.

The Android APK workflow from the prior revision failed before compilation or APK packaging. Its unit-test task could not resolve Maven/Gradle dependencies because Maven Central returned HTTP 429 (Too Many Requests) for multiple artifacts. This is an external dependency-rate-limit failure, not evidence of an Android source/test failure. The APK build and upload steps were skipped as a consequence. Android CI is therefore not verified on that run; it must be rerun after dependency access recovers.

This follow-up is a branch candidate change only. It has not been deployed. Backend CI for the new commits has not yet returned a new run result at the time of this note.
