# Opportunity engine evaluation

## Stage 8: adversarial regression and real-data evaluation

`opportunity-benchmark.mjs` now exercises ten deterministic scenarios:
positive demand/capability gaps, multi-domain intersections, same-domain gaps,
coincidental events, single-source bursts, syndicated publisher aliases, stale
observations, contradiction-heavy evidence, Russian-language signals, and paid-pilot
commercial proof. It reports separate confusion matrices for validation and actionability, per-scenario status/rank/evidence diagnostics, and a bounded 60-signal runtime measurement. The paid-pilot case must reach actionability; a negated willingness-to-pay case may remain a validated hypothesis but must not become actionable.

The benchmark fails on false-positive or missed validation/actionability scenarios and on excessive runtime. These fixtures are regression tests, not live-market accuracy claims. They do not replace human-reviewed labels or establish commercial accuracy.

### Curated public-source snapshot

CI also evaluates a manually curated snapshot of eight real public source records
covering AI/data-centre electricity demand, grid capacity constraints, connection
queues, storage/flexibility measures, regulatory responses and speculative queue
requests. The snapshot includes material from the IEA, S&P Global, Reuters,
BloombergNEF, EPRI, AP and McKinsey. Summaries are paraphrased and source URLs are
retained for provenance.

This checks that the engine can assemble a plausible cross-domain hypothesis while
retaining a counter-signal about speculative demand and refusing to invent a market
size or willingness-to-pay evidence. It is an unlabeled snapshot: it tests source
composition and explainability, not whether the proposed opportunity is commercially
correct. Human-reviewed labels and an actual tenant export are still required for
precision/recall.

### Read-only export and evaluation of real observations

The repository includes a tenant-scoped PostgreSQL exporter. It requires an explicit
authenticated tenant ID, opens a `READ ONLY` transaction, applies a statement timeout,
and exports at most 1,000 observations plus that tenant's entities, relationships,
and evidence links. It does not include the tenant ID in the resulting file.

```bash
DATABASE_URL="$DATABASE_URL" NEXUS_EVAL_USER_ID="<authenticated-tenant-id>" NEXUS_EVAL_OUTPUT=/tmp/nexus-observations.json npm run export:opportunities:dataset
NEXUS_EVAL_DATASET=/tmp/nexus-observations.json npm run evaluate:opportunities:dataset
```

Expected JSON shape:

```json
{
  "name": "source-export-2026-12-06",
  "signals": [
    {
      "id": "observation-id",
      "title": "Source headline",
      "publisherDomain": "publisher.example",
      "publishedAt": "2026-12-05T10:00:00Z"
    }
  ],
  "labels": [
    {
      "id": "reviewed-hypothesis-1",
      "signalIds": ["observation-id"],
      "expected": true
    }
  ],
  "knowledgeGraph": {
    "entities": [],
    "relationships": []
  }
}
```

Labels are optional. Without reviewed labels, the evaluator reports candidate quality
and provenance but deliberately emits no precision/recall. It caps input at 1,000
observations, runs with profile learning disabled, does not persist results, and
retains evidence, thesis, contradiction and rank explanations for human review.

The current CI suite uses deterministic fixtures, the curated public-source snapshot,
and PostgreSQL integration smoke data. It also verifies that an opportunity's
commercial thesis, rank breakdown and explanation trail survive PostgreSQL persistence
and are returned by the authenticated detail API. A lookup from another tenant returns
the same 404 as a missing record. No production observation export has been loaded
into this branch yet, so real-world precision/recall remains unmeasured until an
actual exported dataset is provided and labeled. The exporter and evaluator are
ready for that isolated run.
