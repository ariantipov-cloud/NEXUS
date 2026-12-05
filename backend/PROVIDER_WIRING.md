## Investor-ready provider activation layer (server-side)

- Credentials stay in server secret storage. Status never returns key values.
- A key being present does not activate a provider. Operators must explicitly enable it.
- Free is the default. Hybrid mode is opt-in and paid calls require a durable budget reservation.
- GET /api/admin/providers lists readiness, activation, last test and latency.
- POST /api/admin/providers/:id/test performs a bounded real probe. Search/model probes may consume quota or incur a small charge.
- PATCH /api/admin/providers/:id toggles an already configured, implemented adapter.
- PATCH /api/admin/providers/mode switches between free and hybrid.
- All admin routes require a separately supplied authenticateAdmin function.
- postgres-provider-config.mjs persists flags and telemetry only. Migration 004 is additive and has not been applied to production.

Brave Search and Tavily have concrete search adapters. OpenAI and OpenAI-compatible chat-completion adapters support query understanding/reranking. Image generation is catalogued but deliberately unimplemented and cannot be activated yet.

A provider's price, quota, commercial-use rights and account eligibility must be verified with the vendor. A ready adapter does not guarantee completed vendor verification or available quota.

provider-runtime.mjs connects the activation layer to the real search pipeline. Free mode uses only operator-approved free sources. Hybrid mode wraps paid search calls in budget reservations; paid AI also requires a budget store. A successful connection test is required before activation.
