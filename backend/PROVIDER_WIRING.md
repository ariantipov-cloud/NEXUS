# Provider wiring contract

## Current adapter state
- `createBraveProvider({apiKey})` creates a Brave web-search adapter.
- `createTavilyProvider({apiKey})` creates a Tavily search adapter using Bearer authentication.
- `createTelegramProvider(searchFn)` wraps the existing MTProto search integration.
- `createGitHubProvider()` searches public GitHub issues without credentials.
- `createHackerNewsProvider()` searches public Hacker News stories through Algolia.
- `createOsmProvider()` resolves explicit locations with Nominatim and retrieves nearby mapped features through Overpass; it never runs a global query.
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


## Free public discovery sources
- GitHub public issue search and Hacker News story search are registered as free web-search adapters and enabled by default in the new provider control plane.
- Both adapters are capped at one query per incoming discovery request to reduce pressure on unauthenticated public endpoints. They return source URLs and text evidence; ranking and personal-interest matching remain downstream responsibilities.
- These adapters are implemented in the new Node API provider stack. They are not active in the legacy production Bun Search API until the controlled API migration is completed.
- Do not use unauthorized Reddit scraping. Add Overpass/OSM only with bounded geographic queries, caching, and endpoint throttling; public infrastructure is not an unlimited backend.

## OpenStreetMap demo integration
- OSM is enabled as a free provider in the Node provider control plane; it requires no API key.
- The adapter only runs when the query plan contains an explicit location. It geocodes that location with Nominatim, then queries Overpass for tourism, leisure, amenity, natural and route features.
- Default radius is 5 km and hard-capped at 10 km; result count is bounded, provider calls are limited to one per discovery request, and in-process results are cached for 15 minutes.
- Public endpoint use is throttled to at most one request per second per process. Set `NEXUS_OSM_USER_AGENT` to a stable app identifier/contact before public rollout. Public endpoints are best-effort and may throttle; production scale should use a managed provider or self-hosted infrastructure.
- OSM provides geographic context and places, not live events, business opening verification, inventory, or classified ads. Search/ranking must treat mapped features as leads, not verified offers.
