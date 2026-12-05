# Provider activation and free baseline

- Credentials remain in server secret storage; provider status never returns keys.
- Presence of a key does not activate a provider. A successful connection test is required first.
- Free mode is the default. Hybrid mode is opt-in. Paid search and AI calls require durable budget reservations.
- Admin routes: GET /api/admin/providers, POST /api/admin/providers/:id/test, PATCH /api/admin/providers/:id, PATCH /api/admin/providers/mode. They require a separately supplied admin authenticator.
- Migration 004 stores provider flags and metrics only. It has not been applied to production.
- Brave and Tavily adapters are implemented. OpenAI-compatible intelligence is implemented. Image generation is not yet implemented and cannot be enabled.
- RSS/Atom is implemented for operator-configured HTTPS feeds. It is treated as unknown-cost unless the operator explicitly marks commercial use approved after checking the feed's terms.
- provider-runtime.mjs connects enabled modules to the discovery pipeline. Paid calls require budget reservation; free mode stays independent of paid credentials.
