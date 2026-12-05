# Provider wiring contract

## Product rule
Providers are optional capabilities. NEXUS must remain demonstrable and usable with its free-first baseline when every paid provider is disabled, unconfigured, rate-limited, or unavailable. Paid providers may improve speed, breadth, freshness, quality, uptime, and scale; they must not become required for the core discovery loop.

## Current adapter state
- `createBraveProvider({apiKey})` creates a Brave web-search adapter.
- `createTavilyProvider({apiKey})` creates a Tavily search adapter using Bearer authentication.
- `createTelegramProvider(searchFn)` wraps the existing MTProto search integration.
- `searchProviders()` fans out bounded query variants, forwards temporal/category/location/language/source constraints, isolates provider errors, and deduplicates canonical URLs.

These constructors are reusable adapters, not proof that production calls them.

## Capability classes
- `baseline`: required for the free demonstrator; must have a usable fallback and verified operating terms.
- `optional_free`: usable without direct per-call payment but subject to quotas, commercial terms, and service limits; verify before enabling.
- `paid`: disabled by default; explicit user/operator enablement and budget reservation required.
- `unknown`: excluded until pricing, quotas, and commercial-use rights are checked.

Do not infer a provider's class from its marketing page or historical plan. Record verification date, quota, commercial-use rights, rate limits, and fallback.

## Paid booster contract
Every paid adapter must expose:
- explicit enable/disable state and capability name;
- bounded timeout, retry policy, and concurrency;
- preflight budget reservation and actual usage/cost reporting where available;
- structured provider errors and latency metrics;
- deterministic fallback when disabled, over budget, rate-limited, or unavailable.

No hidden paid calls. No provider key in Android or client code. A paid model may improve query planning or ranking but cannot create evidence or fabricate URLs. Image generation is presentation-only and never a dependency for search or matching.

## Environment variables for future server-side composition
- `BRAVE_SEARCH_API_KEY` — optional secret for Brave adapter.
- `TAVILY_API_KEY` — optional secret for Tavily adapter.
- OpenAI-compatible model credentials — optional server-side booster; no key is required for baseline operation.
- Telegram remains injected from the existing MTProto integration; no Telegram session credentials belong in the Android client.

Never commit secret values. Missing keys or provider outages must not make the free baseline unavailable.
