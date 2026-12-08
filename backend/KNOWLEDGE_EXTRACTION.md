# Evidence-validated knowledge extraction

The worker can optionally invoke a `knowledgeExtractor` adapter for bounded batches of canonical observations. The adapter is feature-flagged and off by default. It receives a compact batch of canonical observations and returns candidate entities and relationships. Its output is untrusted until `validateKnowledgeExtraction` accepts it.

## Required evidence contract

- Every explicit entity must include `type`, `name`, `observationId`, and an exact `quote` of at least 12 characters.
- Every relationship must include typed `from` and `to` entities, an open-vocabulary relationship predicate `type`, `observationId`, exact `quote`, and confidence from 0.55 to 1.
- Observation IDs must belong to the current extraction batch.
- Quotes must occur in the cited observation title/body and contain the extracted entity names.
- Malformed entity/relation labels, unsupported IDs, fabricated quotes, self-links, invalid confidence and oversized batches are rejected. Entity types and relationship predicates are open-vocabulary lowercase snake_case labels, not a fixed industry taxonomy.
- Extraction failures never discard search results. The runtime persists observations without extracted graph data.

## Cost and activation

An adapter must explicitly declare `costClass: 'free'` to run without a budget reservation. Any other cost class is treated as metered/unknown and is disabled unless the operator supplies a positive integer `knowledgeExtractionCostUnits` and a durable `budgetStore`. The runtime reserves before calling the adapter and settles after success; it releases on failure. The configured estimate is operator-owned and must be kept aligned with current vendor pricing.

No extractor is enabled by default. Set `NEXUS_KNOWLEDGE_EXTRACTION_ENABLED=true`, provide a server-side `NEXUS_KNOWLEDGE_API_KEY` (or the existing `GROQ_API_KEY`), and configure every budget/rate variable above to enable the worker path. Optional `NEXUS_KNOWLEDGE_API_BASE_URL` and `NEXUS_KNOWLEDGE_MODEL` select an OpenAI-compatible endpoint. The worker checks that all required graph tables exist before writing; if they do not, it safely skips graph extraction. No migration is applied automatically.

## Built-in adapter

`createOpenAICompatibleKnowledgeExtractor({ baseUrl, apiKey, model, costClass })` provides a ready `/chat/completions` adapter with JSON output, request timeout, and server-side authorization header. Its default cost class is `unknown`, so it will not run until an operator explicitly supplies a positive cost estimate and budget store. Set `costClass: 'free'` only for a genuinely free/local endpoint whose commercial terms and compute costs have been verified.

## Adapter interface

```js
const knowledgeExtractor = {
  costClass: 'free', // or 'paid' when paired with budget configuration
  async extract({ observations }) {
    return {
      extractedBy: 'adapter-name',
      entities: [
        { type: 'company', name: 'Example Ltd', observationId: observations[0].id,
          quote: 'Example Ltd announced a new research partnership' }
      ],
      relationships: [
        { from: { type: 'company', name: 'Example Ltd' },
          to: { type: 'organization', name: 'Research Institute' },
          type: 'partners_with', observationId: observations[0].id,
          quote: 'Example Ltd announced a new research partnership with Research Institute',
          confidence: 0.91 }
      ]
    };
  }
};
```

The quote check proves traceability, not semantic truth. Confidence remains a model-supplied estimate; production quality requires a manually labelled evaluation set and human review of extracted facts.The Worker only enables the built-in unknown-cost adapter when the operator explicitly configures a durable PostgreSQL budget. Required settings are `NEXUS_KNOWLEDGE_DAILY_BUDGET_MICRO_USD`, `NEXUS_KNOWLEDGE_MONTHLY_BUDGET_MICRO_USD`, `NEXUS_KNOWLEDGE_ESTIMATED_BATCH_MICRO_USD`, `NEXUS_KNOWLEDGE_INPUT_MICRO_USD_PER_1K_TOKENS`, and `NEXUS_KNOWLEDGE_OUTPUT_MICRO_USD_PER_1K_TOKENS`. The worker reserves a per-user budget before the upstream call, settles using reported token usage and configured rates (or the batch estimate when usage is omitted), and releases the reservation if extraction fails. Exhausted budgets skip extraction without affecting ordinary discovery. These estimates must be kept aligned with the selected vendor's current pricing.

## Built-in adapter

`createOpenAICompatibleKnowledgeExtractor({ baseUrl, apiKey, model, costClass })` provides a ready `/chat/completions` adapter with JSON output, request timeout, and server-side authorization header. Its default cost class is `unknown`, so it will not run until an operator explicitly supplies a positive cost estimate and budget store. Set `costClass: 'free'` only for a genuinely free/local endpoint whose commercial terms and compute costs have been verified.

## Adapter interface

```js
const knowledgeExtractor = {
  costClass: 'free', // or 'paid' when paired with budget configuration
  async extract({ observations }) {
    return {
      extractedBy: 'adapter-name',
      entities: [
        { type: 'company', name: 'Example Ltd', observationId: observations[0].id,
          quote: 'Example Ltd announced a new research partnership' }
      ],
      relationships: [
        { from: { type: 'company', name: 'Example Ltd' },
          to: { type: 'organization', name: 'Research Institute' },
          type: 'partners_with', observationId: observations[0].id,
          quote: 'Example Ltd announced a new research partnership with Research Institute',
          confidence: 0.91 }
      ]
    };
  }
};
```

The quote check proves traceability, not semantic truth. Confidence remains a model-supplied estimate; production quality requires a manually labelled evaluation set and human review of extracted facts.
