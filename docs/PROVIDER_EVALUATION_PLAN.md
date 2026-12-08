# Search provider evaluation plan

## Objective
Choose providers based on measured unique relevant discoveries, not raw result volume or model count.

## Fixed corpus
Build at least 100 manually labelled queries covering:
- Russian and English news and evergreen facts.
- Local events and communities.
- Jobs, classifieds, offers, and services.
- Telegram-specific discovery.
- Long-tail interests and cross-interest opportunities.

Each query must record intent, category, language, explicit location, freshness requirement, required/excluded concepts, and relevant source URLs or a reviewed relevance rubric.

## Shadow run
Run the same corpus against existing Bing-backed retrieval, Brave, and Tavily with identical limits and deadlines. Keep provider outputs separate before merging.

## Metrics
- Precision@5 and Recall@K against the labelled set.
- Unique relevant candidates contributed by each provider.
- Duplicate and overlap rates.
- Freshness and timestamp coverage.
- Location correctness.
- Provider success/timeout/error rate.
- p50/p95 latency.
- Cost per relevant result and quota consumption.

## Decision rule
A provider is enabled only if it contributes unique relevant candidates or materially improves quality/latency at an acceptable cost. It remains optional and can be disabled independently.

## Safety
No live provider call may spend money until the provider's current plan, quota, commercial-use rights, and budget are checked. Keep keys server-side.


## Executable evaluation harness
Run `npm run evaluate:search -- ./evaluation-corpus.json` from `backend/`. The corpus is a JSON object with a `queries` array. Each query records query text, expected relevant URLs, optional explicit location/freshness window, latency/error metadata, and captured results with URL, provider, rank, publication date and resolved location.

The harness reports duplicate-collapsed macro Precision@5 and Recall@K, duplicate rate, publication-date freshness coverage, explicit-location correctness, source attribution coverage, p50/p95 query latency, error rate, and unique relevant contributions per provider. It evaluates captured runs only; it does not call providers, infer relevance labels, or manufacture live quality results. It also reports per-provider run success/error/timeout rates, result and duplicate counts, relevance precision, and p50/p95 latency when `providerRuns` diagnostics are present in each query capture. Missing provider diagnostics remain null rather than being interpreted as zero failures or perfect success. The accompanying `evaluation-corpus.example.json` is an empty schema template. Build a reviewed corpus of at least 100 Russian/English queries before using these metrics for provider decisions.
