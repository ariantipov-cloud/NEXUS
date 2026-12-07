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

## MTProto library lifecycle finding — 2026-12-07

A review of the current upstream teleproto implementation found a concrete mechanism that closely matches the production warning:

- TelegramBaseClient._setConfig() schedules a delayed config reload.
- _reloadConfig() later invokes help.GetConfig() and, on failure, logs the exact warning pattern 'help.getConfig failed, retrying in 60s' and schedules another retry.
- disconnect() stops the update loop, disconnects the sender, resets file state and update state, but does not clear _configTimer or mark the client destroyed.
- destroy() sets _destroyed, clears _configTimer, calls disconnect, closes the network and destroys update state.
- Therefore, when an operation calls disconnect() and discards the client, its scheduled config reload can remain alive and later attempt an RPC on the disconnected client. This is a strong source-level explanation for the repeated warning, not yet proof that the exact installed production package version has identical implementation.

The live Railway service is configured with the Bun function image ghcr.io/railwayapp/function-bun:1.4.4 and the recovered inline source imports teleproto. The currently published teleproto FAQ explicitly says Bun is not a targeted or tested runtime. The exact installed teleproto version in the live deployment has not yet been established from the available deployment metadata. Runtime compatibility is therefore a separate confirmed risk to resolve, not a reason to switch runtimes blindly.

### Candidate remediation

A non-deployed candidate now:
1. Serializes search, auth-start and auth-complete through one process-local gate.
2. Uses client.destroy() at the end of every operation, including failed connection cleanup, instead of only client.disconnect().
3. Reads pending authentication state inside the gate so an auth-start cannot race with a stale pre-gate DB read.
4. Preserves the original connect error if cleanup also fails. It now fails closed before connecting if the installed client does not expose destroy(); a disconnect-only fallback would reintroduce the delayed-timer risk.

### Remaining verification

- Establish the exact teleproto version resolved by the live deployment and compare its disconnect() / destroy() implementation.
- Run a minimal fake-timer or instrumented library test proving disconnect() leaves the config timer active while destroy() clears it.
- Verify whether the deployed Bun runtime is actually causing incompatibility; compare under a supported Node.js runtime in an isolated non-production environment.
- Run the candidate's lifecycle tests and full backend CI.
- Do not deploy this candidate until compatibility is proven and explicit production approval is given.

This narrows the repeated warning to a likely library lifecycle bug: the service currently calls disconnect() where the upstream implementation's full teardown is destroy(). It does not establish that all MTProto transport failures are fixed.

The current Railway MTProto service configuration reports one replica in the IAD region. The process-local operation gate therefore covers the currently configured topology; if replica count is increased later, the gate will no longer coordinate all clients and must be replaced or supplemented with cross-replica coordination.
