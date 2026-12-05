# Provider wiring contract

## Current adapter state
- `createBraveProvider({apiKey})` creates a Brave web-search adapter.
- `createTavilyProvider({apiKey})` creates a Tavily search adapter using Bearer authentication.
- `createTelegramProvider(searchFn)` wraps the existing MTProto search integration.
- `searchProviders()` fans out bounded query variants, forwards temporal/category/location/language/source constraints, isolates provider errors, and deduplicates canonical URLs.

## Important: not yet production-wired
These constructors are reusable adapters, not proof that the Railway Search API calls them. Production source recovery and a controlled integration are still required.

## Cost policy
A provider must explicitly declare `costClass`. The provider registry excludes unknown-cost and paid providers in free mode. Do not mark a provider free until its current plan, quota, commercial-use terms, and applicable limits have been verified.

## Required environment variables for a future server-side composition
- `BRAVE_SEARCH_API_KEY` — optional secret for Brave adapter.
- `TAVILY_API_KEY` — optional secret for Tavily adapter.
- Telegram remains injected from the existing MTProto integration; no Telegram session credentials belong in the Android client.

Never commit secret values. Paid providers must be explicitly enabled and guarded by a budget reservation. A missing key or provider outage must not make the free baseline unavailable.
