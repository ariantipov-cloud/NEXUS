# Commercial opportunity ranking

## Stage 6: rank by commercial potential, not attention

The ranking layer orders opportunities using evidence quality, independent supporting
publishers, demand proof, delivery feasibility, novelty, timing/lifecycle momentum,
commercial readiness, explicit market-scale evidence, contradictions, barriers and
overall risk.

Direct paid pilots, signed contracts, revenue, pricing, customer interviews, waitlists,
working prototypes and deployment evidence influence commercial readiness or
feasibility only when those fields are present in the source observations. Market size
is read only from explicit monetary fields (TAM/SAM/SOM, market spend, addressable
revenue) or explicit buyer/customer counts. If neither exists, market scale is
reported as unknown and given a neutral placeholder rather than fabricated.

Views, likes, shares, impressions, raw mention counts and other popularity metrics
are intentionally excluded from the formula. Popularity can help discovery, but it
does not prove that a buyer has a costly problem or will pay to solve it.

Expired and invalidated candidates are explicitly demoted to the `watch` tier,
even if their historical evidence score remains high. Near-duplicate candidates
that share most of their evidence and semantic anchors are consolidated before
validation, preserving the union of source evidence and candidate variants.

Each result carries a deterministic rank score, confidence coverage, tier
(`priority`, `investigate`, `watch`), component breakdown, market-scale evidence,
commercial-proof counts and an authored rationale. Ties use confidence and stable
IDs, so repeated runs do not reshuffle equal candidates randomly.

## Persistence and API surface

The final rank score, tier, confidence coverage and full component breakdown are
stored in the opportunity `dimensions` JSON. The commercial thesis, evidence
assessment and complete explanation trail are stored with the hypothesis. The
PostgreSQL repository hydrates these fields for `GET /api/v1/opportunities`, and
orders saved opportunities by rank score with a legacy-score fallback. The
`GET /api/v1/opportunities/:id` detail route returns the same tenant-scoped thesis,
evidence, rank breakdown and explanation trail. Existing rows remain readable
without a schema migration.
