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
- `TAVILY_DEMO_ENABLED=true` — explicitly enables Tavily's free Researcher allowance in free mode for investor demos. Keep the provider at `basic` search depth and one Tavily query per incoming search request. The free allowance is finite (currently 1,000 credits/month; basic search costs 1 credit), so this is a bounded demo source, not a production-scale quota.
- Telegram remains injected from the existing MTProto integration; no Telegram session credentials belong in the Android client.

Never commit secret values. Paid providers must be explicitly enabled and guarded by a budget reservation. A missing key or provider outage must not make the free baseline unavailable.


## Free demo wiring (December 2026)
- Tavily is classified as `free` only when `TAVILY_DEMO_ENABLED=true`; otherwise it remains `paid_or_quota` and is excluded from free mode.
- The demo flag also enables Tavily by default when the key is present. No payment method or pay-as-you-go should be enabled for the demo key.
- The adapter enforces `maxQueriesPerRun=1` so query expansion does not multiply Tavily calls. The monthly account credit limit remains enforced by Tavily; monitor its dashboard and disable the flag when the demo allowance is exhausted.
- Do not enable this flag on the production worker until the legacy API migration and request-volume guard are verified.
