# Universal Discovery Contract v1.0

## Purpose

NEXUS uses one evidence envelope for every discovery type. Discovery types do not share one usefulness formula. The commercial Opportunity Engine remains a separate specialist and is not allowed to certify commercial opportunities through generic feed ranking.

## Supported discovery types

- `general`: fallback when the source does not provide a trusted type.
- `content`: articles, media, learning material and topical updates.
- `event`: dated events, sessions, concerts and activities.
- `product`: products, listings and offers.
- `place`: venues, services and geographic destinations.
- `community`: public groups, clubs and interest communities.
- `social`: people-related public discovery, only with explicit consent and public visibility.
- `opportunity`: commercial hypotheses; delegated to Opportunity Engine.

Types are open to extension, but unknown values normalize to `general`. Do not infer a specific type from arbitrary provider category strings.

## Evidence envelope

Every surfaced record carries:
- stable record ID and title/content;
- canonical source identity and safe HTTP(S) source URL when available;
- retrieval timestamp (explicit upstream value preferred; otherwise the envelope creation time);
- evidence references;
- human-readable selection explanations;
- validated action links;
- type, utility score, policy version and source-strategy descriptor.

Missing provenance is represented as null/unknown. The contract must never fabricate a publisher, URL, evidence item or explanation.

## Type-specific utility

Utility dimensions are relevance, freshness, quality/confidence, actionability, source diversity and novelty. Weights and minimum thresholds are defined per type in `discovery-contract.mjs`.

- Events weight freshness and practical actionability more heavily.
- Products weight quality and actionability.
- Places weight local relevance and actionability.
- Communities weight relevance and novelty.
- Social records require explicit consent and public visibility.
- Commercial opportunities are delegated and cannot be validated by the generic utility scorer.

The score is a ranking aid, not proof of factual correctness or commercial demand.

## Personal context and privacy

The existing profile and intention model remains the source of user context. Discovery matching uses interests, exclusions and active intentions. Location is used only under the existing profile privacy setting. Learning from feedback remains controlled by `allowProfileLearning`.

Social discovery is additionally denied unless the individual record explicitly has `consent: true` and `visibility: public`. This is a conservative gate, not permission to scrape private accounts or infer sensitive personal traits.

## Source strategies

`discoverySourceStrategy(type)` describes eligible source families and freshness expectations. It is a routing contract for provider adapters, not a claim that every listed source is already connected or currently collected. Adapters must report coverage, retrieval time, quota, freshness and failures. No global Telegram or social-network coverage may be claimed.

## Integration status and limits

The discovery engine now attaches the universal envelope, applies type-specific utility scores for ordinary records, routes commercial opportunity records away from generic discovery, and blocks social records without explicit consent and public visibility.

Provider-specific retrieval orchestration is not silently changed by this contract. Each adapter must be connected and tested separately. Android presentation and user feedback wiring remain downstream integration work.

## Tests

`discovery-contract.test.mjs` covers normalization, safe action URLs, type-specific scoring, commercial delegation, social consent, and source strategy descriptors. `discovery-engine.test.mjs` continues to cover evidence grouping, personalization, graph links, temporal signals and ranking behavior.
