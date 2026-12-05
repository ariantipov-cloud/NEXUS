# Opportunity engine evaluation

## Stage 8: adversarial regression and real-data evaluation

`opportunity-benchmark.mjs` now exercises ten deterministic scenarios:
positive demand/capability gaps, multi-domain intersections, same-domain gaps,
coincidental events, single-source bursts, syndicated publisher aliases, stale
observations, contradiction-heavy evidence, Russian-language signals, and paid-pilot
commercial proof. It reports a confusion matrix, per-scenario status/rank/evidence
diagnostics, and a bounded 60-signal runtime measurement.

Every returned candidate in the benchmark must retain source evidence, a commercial
thesis, an evidence assessment, a ranking breakdown, and explanation records. The
benchmark fails on false-positive or missed validated scenarios and on excessive
runtime. These fixtures are regression tests, not live-market accuracy claims.

### Read-only evaluation of exported observations

A real observation export can be evaluated without writing to production:

```bash
NEXUS_EVAL_DATASET=/path/to/observations.json npm run evaluate:opportunities:dataset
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

The current CI suite uses deterministic fixtures and PostgreSQL integration smoke
data. No production observation export has been loaded into this branch yet, so
real-world precision/recall remains unmeasured until an actual exported dataset is
provided and labeled.
