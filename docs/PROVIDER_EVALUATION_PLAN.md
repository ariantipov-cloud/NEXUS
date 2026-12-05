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
