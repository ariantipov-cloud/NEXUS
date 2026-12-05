# Evidence-validated knowledge extraction

The discovery runtime can accept an optional `knowledgeExtractor` adapter. It receives a compact batch of canonical observations and returns candidate entities and relationships. Its output is untrusted until `validateKnowledgeExtraction` accepts it.

## Required evidence contract

- Every explicit entity must include `type`, `name`, `observationId`, and an exact `quote` of at least 12 characters.
- Every relationship must include typed `from` and `to` entities, an allowlisted relationship `type`, `observationId`, exact `quote`, and confidence from 0.55 to 1.
- Observation IDs must belong to the current extraction batch.
- Quotes must occur in the cited observation title/body and contain the extracted entity names.
- Unknown entity/relation types, unsupported IDs, fabricated quotes, self-links, invalid confidence and oversized batches are rejected.
- Extraction failures never discard search results. The runtime persists observations without extracted graph data.

## Cost and activation

An adapter must explicitly declare `costClass: 'free'` to run without a budget reservation. Any other cost class is treated as metered/unknown and is disabled unless the operator supplies a positive integer `knowledgeExtractionCostUnits` and a durable `budgetStore`. The runtime reserves before calling the adapter and settles after success; it releases on failure. The configured estimate is operator-owned and must be kept aligned with current vendor pricing.

No extractor is enabled by default. No API key is required for ordinary free-first discovery. API credentials belong only in server-side configuration.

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
