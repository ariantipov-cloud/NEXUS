# NEXUS engineering status — 2026-12-05

## Repository and active branch
- Private repository: `ariantipov-cloud/NEXUS`.
- Active integration branch: `nexus/rebuild-search-core-2026-12-05`.
- Railway GitHub App is installed for the account; the worker service follows this branch.
- The complete backend module set from `engineering/verified-baseline` has been imported into this branch, including persistence, authentication, API handlers, provider control plane, knowledge extraction, and migrations.
- Branch additions include the Railway worker, Groq-assisted source judging, deterministic cross-interest query expansion, rotating pair coverage, generic-interest filtering, a Node API bootstrap, backward-compatible internal search, and MTProto provider wiring.

## Automated verification
Latest completed GitHub Actions run:
- `npm test`: 180 passed, 0 failed in the latest completed full CI run (commit 9639db60).
- `npm run check`: passed for all backend .mjs files.
- `npm run benchmark`: passed.
- `npm run integration:smoke`: passed against an ephemeral PostgreSQL 16 service.

The PostgreSQL smoke test applies all nine migrations to a clean database with the legacy demo tables represented, boots the new API, checks health and auth boundaries, and performs a mocked GDELT-backed internal search through the legacy worker response contract. It does not modify production data or call paid providers.

The benchmark is synthetic regression coverage only. It is not evidence of live-web relevance, real-world precision, recall, or business value.

## Railway worker
- `nexus-worker` is connected to this branch and deployed successfully.
- Cron schedule: every 30 minutes.
- Uses PostgreSQL, the existing Search API internal endpoint, and a server-side Groq key reference.
- Each cycle skips generic labels such as “Новости”, scans five meaningful interests, rotates through six pairs, and uses deterministic two-query expansion.
- One Groq batch judge call is reserved for candidates found across the whole cycle; completion tokens are capped at 160 to reduce TPM reservations.
- Combined searches against the legacy API returned zero results. The Worker now reuses results from the two individual interest searches to build candidate pools. The first diagnostic cycle produced 15 candidates across six pairs; the next, with a two-candidate-per-pair cap, produced 10 candidates. Groq still returned HTTP 429, so no AI-verified discoveries were accepted. The worker safely fell back to strict lexical validation and saved 11 ordinary results with no errors. The request was reduced to 160 completion tokens, capped at six evidence candidates per batch, and shorter source snippets; full rate-limit reset metadata is being captured for the next cycle.
- Groq success is not yet verified after the tighter six-candidate/160-token budget; the next candidate-bearing cycle must confirm it. Do not claim AI-verified bridge quality until that happens.
- Pair selection rotates across cycles instead of repeatedly scanning only the first six combinations. The latest Worker iteration adds a dedicated bounded search for each selected interest pair, while retaining individual-interest result pools as fallback. With the current limits this means up to five individual-interest searches plus six pair searches per cycle; `synergyQueries` and per-pair diagnostics expose actual retrieval rather than counting a planned bridge as a search.

## Production Search API: do not replace yet
- The existing production Search API remains on its legacy embedded Bun implementation.
- Live logs have shown irrelevant results and location noise; its current scoring is primarily token overlap.
- The new Node API v2 bootstrap is in the branch and has passed an isolated PostgreSQL integration smoke test. It is not deployed as the production Search API.
- The new API can use the existing MTProto connector through `NEXUS_MTPROTO_URL` and `NEXUS_CONNECT_KEY`, plus the free GDELT adapter.
- The source recovered from Railway configuration is not a trustworthy lossless source of truth. Do not overwrite production from that extraction.
- The new API still needs a reviewed environment configuration and live provider relevance evaluation before rollout.

## Database and rollout safety
- Nine additive SQL migrations are imported and validated against an ephemeral PostgreSQL database, but have **not** been applied to production.
- Production database backups/PITR are not configured. Do not apply migrations until a recovery plan and an isolated staging database are available.
- No paid provider is enabled by default. Provider cost classifications and commercial-use terms must be verified before activation.
- Android Gradle build remains unverified.

## Next gates
1. Confirm a candidate-bearing Worker cycle succeeds with Groq under the 600-token completion cap; inspect the exact 429 reset details if it still fails.
2. Improve and benchmark bridge quality against a manually labelled Russian/English corpus, including local Nha Trang cases.
3. Prepare an isolated staging environment with a recoverable database and verify the new API against live GDELT and MTProto results.
4. Compare providers on Precision@5, Recall@K, freshness, location correctness, overlap, errors, p95 latency, and cost per relevant result.
5. Only then prepare a reviewed production rollout with rollback.


## Unified discovery engine — implementation in progress
- Added `backend/discovery-engine.mjs`: a deterministic evidence-first composition engine above retrieval.
- It normalizes flat provider candidates and canonical observation records, applies hard user exclusions, matches active intentions and multiple interests, detects cross-interest synergy, deduplicates canonical URLs/content while retaining alternate-source provenance, clusters related observations, computes a transparent score vector, explains each score with evidence, and sorts a bounded feed.
- Extension contracts allow future entity extractors/enrichers and scoring dimensions without rewriting the core. Adapter failures are isolated and reported.
- `discovery-service.mjs` now delegates personalized feed generation to the engine and persists the selected candidate match.
- Added focused engine and service integration tests. A previously existing Unicode tokenization defect in the free intelligence baseline was corrected: the regular expression had escaped Unicode property classes twice, causing Russian/English profile-overlap tokenization to fail.
- CI is being used as the authoritative runtime check. Do not treat the engine as production-ready until the complete branch test suite passes and labelled live relevance evaluation is completed.
- This is development-branch code only. No Railway production API or database migrations were changed.

- Follow-on graph integration: extracted entities now retain the observation IDs that substantiate them; migration 008 adds tenant-scoped entity-evidence links; the PostgreSQL knowledge repository exposes bounded graph snapshots; discovery can connect otherwise unrelated observations through validated relationship edges and explain the edge plus its supporting evidence. Integration smoke now applies all eight migrations, persists an evidence-backed graph, verifies the legacy discovery-feed bridge and checks the tenant-scoped graph read. Migration 008 is not applied to production.

- Railway deployment observation: the connected `nexus-worker` service auto-deployed the branch's clustering-optimization commit `9da979c` successfully. This is the Worker service only; the production Search API was not replaced, and no production SQL migration was applied. The latest full CI run for this exact optimization commit is still in progress.


## Opportunity detection engine — development branch
- Added a dedicated pipeline after personalized discovery: opportunity candidate generation, demand/supply gap detection, cross-domain bridge discovery, demand-to-capability matching, structured hypothesis generation, validation, scoring, lifecycle, learning and actionability.
- Gap types include demand, capability, access, cost and integration barriers. Candidates can be generated from structured metadata or conservative Russian/English text patterns; domain inference also uses explicit tags and the existing knowledge graph.
- Validation checks independent-provider diversity, evidence coverage, freshness and temporal trend strength, positive and contradictory evidence, supply feasibility, and competitive/alternative-solution pressure. Each hypothesis contains assumptions, counter-hypotheses, evidence provenance and next validation actions.
- Scoring exposes demand, gap, feasibility, timing, cross-domain fit, monetization potential and evidence quality separately from confidence and risk. Scores are heuristic and are not calibrated probabilities, proof of demand, or profitability estimates.
- Opportunities have stable semantic fingerprints, tenant-scoped PostgreSQL persistence, lifecycle states (detected, emerging, validated, actionable, developing, expired, invalidated), stale-record expiry, a history endpoint (GET /api/v1/opportunities) and explicit feedback (POST /api/v1/opportunities/{id}/feedback).
- Per-user opportunity preferences learn from explicit feedback only when privacy.allowProfileLearning is enabled. Learning is bounded to the latest 500 events and is not global model training.
- CI includes opportunity unit fixtures, a synthetic precision/recall regression benchmark and PostgreSQL persistence smoke. The latest completed full CI run at commit 9639db60 passed 180 tests, syntax checks, all three deterministic benchmarks and PostgreSQL integration smoke.
- Migration 009 is additive and has not been applied to production. The production Search API and Worker deployment have not been replaced by this development branch.


## Stage A — unified intelligence core (implementation update)
- Added `backend/evidence-normalization.mjs` as a shared discovery-side contract: canonical HTTP(S) URLs, tracking-query cleanup, publisher-domain identity, normalized timestamps, bounded text, stable fallback IDs, and explicit provenance/evidence envelopes. Empty/non-object inputs are reportable rather than silently converted into evidence.
- Routed the discovery engine through this contract before enrichment and again after enrichers so provider output and enrichment patches share one normalized shape.
- Temporal corroboration now identifies publishers by explicit publisher/source domain or URL host before falling back to provider labels. Multiple aggregators pointing to one publisher no longer automatically count as independent publishers.
- The canonical information model now records `publisherDomain` on normalized observations, allowing identity to survive persistence and later discovery runs.
- Added regression tests for URL canonicalization, unsafe schemes, provenance preservation, invalid/empty rows, same-publisher syndication, and discovery evidence output.
- Added `.github/workflows/backend-ci.yml` to run the full Node test suite, syntax checks, deterministic benchmarks, and PostgreSQL/API integration smoke on pushes to the integration branch and pull requests.
- These changes are on the development integration branch. The new tests have been committed but have not yet been executed in this environment; a successful CI run is required before claiming Stage A verified.
- No production Search API replacement, production migration, paid provider activation, or Android rollout was performed.


## Cross-interest retrieval and publisher-level validation — 2026-12-05
- Worker now performs a dedicated combined-interest retrieval for each selected pair instead of only recycling the two individual result pools. Candidate pools merge direct pair results with both interest-specific pools, deduplicate canonical HTTP(S) URLs, and retain whether a result came from a pair query.
- Pair-query count is bounded by `NEXUS_WORKER_MAX_PAIRS`; query text preserves the interests' language and does not append English-only terms.
- Worker URL normalization now rejects non-HTTP(S) schemes, removes tracking parameters/fragments, normalizes host/default ports and sorts remaining query parameters.
- Opportunity validation now derives corroboration identity from publisher domain or evidence URL host before falling back to provider labels. This prevents multiple aggregators of one publisher from being counted as independent confirmation.
- Added regression tests for pair-query generation, unsafe URL schemes, canonical URL normalization, and publisher-domain deduplication.
- The duplicate legacy `NEXUS core CI` workflow was changed to manual dispatch only. `NEXUS backend CI` remains the automatic branch/PR gate and includes unit tests, syntax checks, synthetic benchmarks, and ephemeral PostgreSQL/API integration smoke.
- Production Worker deploys the branch automatically; the latest deployment is being monitored separately from GitHub test results. Production Search API and PostgreSQL schema remain untouched.



## Intelligence integration iteration — retrieval fairness and fallback quality
- Pairwise bridge candidate judging now allocates the six-item evidence budget round-robin across selected interest pairs. A large result pool for the first pair can no longer starve later pairs.
- Deterministic fallback now requires direct lexical evidence from both interests but accepts partial coverage (at least half the meaningful terms per side), avoiding the previous all-terms requirement while still rejecting single-interest-only matches.
- Worker run telemetry now records individual and pairwise result counts separately, including attempted pair queries that fail. This distinguishes query execution, retrieval yield, candidate selection and accepted bridges.
- Added regression coverage for pair fairness, partial two-sided lexical evidence and source-origin tracking.
- This iteration remains free-first; no paid provider was newly activated, no production API replacement was made, and no production database migration was applied.


## Domain-neutral core refactor — 2026-12-06

- Removed hand-authored interest synonym aliases and topic-pair query templates. Morphology remains a conservative lexical normalization step; semantic equivalence must be supported by extracted evidence or a validated graph relationship.
- Cross-interest synergy now requires full coverage of each participating interest in the deterministic lexical path, or a verified graph relationship connecting entities that match distinct interests. Partial matches can still contribute to ordinary relevance.
- Evidence clustering no longer adds location or timestamp proximity as standalone relation strength. Shared geography/time can contextualize evidence but cannot manufacture a relationship.
- Removed the fixed industry taxonomy from opportunity signal extraction. Domain labels are open-vocabulary source metadata; they are not inferred from a small keyword dictionary.
- Cross-domain and demand/supply candidates now require evidence links. Shared location or different category labels alone cannot create an opportunity.
- Added a generic evidence-link helper using explicit shared entities, graph relationships, or multiple specific shared terms with common noise words excluded.
- Knowledge extraction now accepts open-vocabulary entity types and relation predicates. The Worker has an opt-in, bounded extraction path that validates exact source quotes and checks all tenant graph and budget tables before persisting. It remains disabled unless `NEXUS_KNOWLEDGE_EXTRACTION_ENABLED=true`, a server-side key, daily/monthly micro-USD limits, per-batch estimates and input/output token rates are configured. Budget reservations are per user; exhaustion skips extraction.
- Production migrations were not applied, production Search API was not replaced, and no live knowledge extraction was enabled. CI must pass before this iteration is considered verified; labelled live-data precision remains unmeasured.


## Global discovery and geographic neutrality — 2026-12-06
- NEXUS retrieval is domain- and geography-neutral by default. User/device/profile location is contextual metadata, not an implicit hard filter for global queries.
- Explicit locations in a query take precedence. Device/profile location may constrain retrieval only when the query explicitly requests local context (for example, “near me”) or the caller explicitly sets `useUserLocation=true` / `scope=local`.
- Global queries must remain eligible for evidence from any country. Cross-region relationships are evaluated by evidence, entities, time and causal/structural links; geographic proximity alone neither creates nor blocks a relationship.
- Local discovery is a specialized scope, not the default behavior of the intelligence core. OSM remains a location-only context provider and must not define the global retrieval strategy.
- Evaluation corpus must be geographically balanced and multilingual. Include global/no-location queries, explicit city/country queries across multiple regions, near-me queries with injected location context, cross-border signal pairs, and hard negatives where location is mentioned but is not the topic.
- Do not tune retrieval thresholds or benchmarks solely against Nha Trang or any single city. Local Nha Trang examples may remain as one small slice of the evaluation set.
- Current implementation adds explicit global/local query scope and prevents profile/device location from silently constraining global queries. Regression tests cover global-query neutrality and explicit near-me context. Await full CI before treating this change as verified.


## Global retrieval hardening — 2026-12-06
- Query planning now preserves explicit local intent over conflicting upstream global defaults, and activates required-location semantics when an upstream caller explicitly requests local scope.
- Explicit multi-region queries can retain up to five named locations, including generic country/city names outside the small alias catalogue (for example, comparisons between Brazil and Indonesia or Kenya and Chile). Canonical known aliases are deduplicated against their original text forms.
- Brave search no longer silently forces Russian for unknown or unsupported query languages. A language hint is sent only when the query language is confidently supported or an explicit provider default is configured.
- GDELT's unconstrained searches now use a seven-day default window. Previously, the orchestrator passed `days: null`, which bypassed the adapter's JavaScript default and was clamped to a one-day search window. Explicit requested windows remain bounded to 1–90 days.
- Regression tests were added for local/global scope precedence, multi-country extraction, unknown-language neutrality, and GDELT's default horizon.
- Verification status: the previous CI run exposed assertion-expectation mismatches in the new scope tests; those expectations were corrected. Later commits containing the multi-location and provider changes have not yet produced a CI run in GitHub Actions. Do not treat this iteration as verified until the full backend CI, syntax checks, benchmarks, and PostgreSQL/API smoke pass.
- These changes are confined to the development branch. No production Search API cutover, production migration, paid provider activation, or production deployment was performed.

 
## Cross-language entity convergence — 2026-12-06
- Evidence links now recognize typed entity aliases, canonical entity IDs, and namespace-qualified external identifiers. This permits independently extracted Japanese/English names to resolve to one entity when the extractor supplies a verified shared alias or stable identifier; names are not machine-translated or guessed by lexical heuristics.
- Entity matching is type-scoped and excludes geographic entities from cross-domain evidence links, preventing a shared place or identifier collision from manufacturing a relationship.
- Temporal signal constellations now use the same entity identity evidence to connect observations whose source text is in different languages. Entity-backed motifs are retained separately from lexical motifs and keep their supporting observation IDs, source diversity and active days.
- Added regression tests for localized aliases, stable external IDs, entity type collisions, and a Japanese/English/German cross-language signal cluster.
- Verification is pending the full backend CI run. These are development-branch changes only; no production API cutover, migration, paid provider activation, or deployment was performed.


## Evidence-backed causal event chains — 2026-12-06
- Causal hypothesis matching now accepts typed, verified entity aliases, canonical IDs, and type-scoped external identifiers. This allows cross-language observations to be associated without guessing translations.
- Geographic entities are excluded from causal entity matching. A shared city/country can provide context but cannot create an event relationship.
- The opportunity candidate generator now composes causal edges into bounded event-chain candidates only when at least three observations, at least two publisher identities, and a source-stated or plausible mechanism hypothesis are present.
- Every chain retains the underlying causal edges, confidence assessments, contradiction status, source evidence and falsification checks. The output explicitly marks causalityProven=false; temporal order and entity overlap are not treated as proof.
- Added integration tests for a multilingual three-source event chain and rejection of same-publisher repetition.
- A prior complete CI run passed tests, syntax, deterministic benchmarks, and PostgreSQL/API integration smoke before this causal-chain integration. The new commits still require a fresh full CI run before verification.
- Development branch only. No production Search API cutover, production migration, paid provider activation, or deployment was performed.


## Causal evidence retention and commercial ranking — 2026-12-06
- Opportunity candidate deduplication now unions causal edges by directed observation pair and retains an explicit `hasCausalChain` marker plus `causalityProven=false`. Causal evidence is no longer lost when a causal-chain candidate merges with a market-gap or cross-domain candidate.
- Causal-chain integration fixtures now include explicit mechanism language and assert the causal engine's edge output before testing the composed opportunity candidate. Same-publisher variants are rejected through the candidate chain's independent-source gate.
- Commercial ranking now exposes `causalCoherence`, accepted mechanism-edge count and independent-causal-evidence metadata as a separate score component. Contradicted edges and weak associations do not contribute.
- The first CI run after adding the causal ranking component exposed a calibration regression: a previously priority-ranked commercial-proof fixture fell to investigate. The ranking formula was adjusted to preserve the existing commercial/evidence weights and add causal coherence as a bounded incremental component instead of taking weight away from established dimensions.
- Verification: the candidate-deduplication/causal-chain iteration passed the full backend CI, syntax checks, deterministic benchmarks and PostgreSQL/API integration smoke. The later ranking iteration exposed the calibration regression above; the fix has been committed but a fresh CI run for that exact fix is still pending. Do not mark the ranking iteration verified until it passes.
- Development branch only. No production Search API cutover, production migration, paid provider activation, or production rollout was performed.


## Source independence and temporal acceleration hardening — 2026-12-06
- Critical false-independence path fixed in causal-chain candidate generation: distinct domains are no longer treated as independent publishers when they share publisher-family/network/owner/syndication metadata. Candidate generation now uses the same publisher identity normalization as evidence normalization and the causal hypothesis engine.
- Added regression coverage for three different outlet domains belonging to one publisher family; this must not produce a multi-source causal chain.
- Critical temporal scoring weakness addressed: weak-signal acceleration no longer compares the first and second halves of an arbitrary-sized cluster by raw article count. It now compares equal 14-day windows anchored to the newest observation and counts distinct publisher-family independence keys in each window. When no baseline window exists, acceleration is neutral (0.5), not fabricated growth.
- The constellation output now includes the acceleration window size, independent-source counts and baseline-availability flag for explainability.
- Added regression coverage where multiple recent articles from one publisher family must count as one independent source, even when domains differ.
- Verification status: code and tests committed to the development branch. GitHub workflow runs for the newest commits have not yet been surfaced by the connector, so these latest changes are pending CI verification. Earlier causal-chain integration passed its full CI run; the subsequent ranking calibration regression was corrected but likewise awaits a fresh green run.
- No production deployment, migration, provider spend, or production cutover.


## Unified explainable opportunity evidence graph — 2026-12-06
- Added `backend/opportunity-evidence-graph.mjs` as a deterministic graph projection over the evidence already collected by the opportunity pipeline.
- Graph nodes preserve observation, publisher-family and domain provenance; evidence edges preserve supporting, contradicting and neutral polarity; causal hypotheses and recurring weak-signal motifs are represented as explicitly typed, non-proven edges.
- Every edge carries a basis and evidence observation IDs. The graph includes summary counts and explicit limitations; it does not infer causality from shared domains or motifs.
- Integrated the graph into standard opportunity discovery and the final enrichment pass so generated mutations also receive an evidence graph.
- Added unit tests for provenance, polarity, causal/motif links, unknown signal handling, and a pipeline-level assertion that graph output is exposed to clients.
- Verification: PR #15 backend CI run #937 was observed in progress on the preceding head. The evidence-graph and final integration tests were committed after that run started; no green CI result for the latest head is yet confirmed.
- Scope remains development-only; no production deploy, schema migration, API cutover or paid-provider activation.


## Evidence graph integration follow-up — 2026-12-06
- The graph is attached after causal hypotheses are populated for ordinary candidates and in the final enrichment pass for generated mutations.
- Client-facing opportunity explanations now include an `evidence_graph` entry; graph nodes and edges retain source IDs and URLs so the UI can trace every displayed relationship to observations.
- Added pipeline-level regression coverage to ensure discovery exposes the graph, not merely the standalone graph builder.
- PR #15 backend CI run #937 passed the unit/regression-test step on the preceding head (before evidence-graph integration). Syntax, deterministic benchmarks and PostgreSQL/API integration smoke subsequently completed successfully. The run covered the ranking-calibration fix, publisher-family independence guard and 14-day source-independent acceleration, but not the later evidence-graph commits. The latest evidence-graph commits are not included in that run and remain pending CI.


## Retrieval reliability incident — 2026-12-07

- Root-cause review found that the GDELT adapter silently returned an empty result set whenever a different query arrived while a request was in flight or inside the provider throttle interval. Search orchestration runs provider variants concurrently, so valid queries could be discarded as if GDELT had found nothing. This directly weakened multi-variant retrieval and could explain zero-result query paths without a visible provider error.
- GDELT now declares a one-query-per-search-run limit, serializes distinct upstream requests, waits for the configured throttle interval instead of silently dropping work, caches exact-query responses for a bounded TTL, and propagates cancellation through queued waits and upstream fetches. Regression tests cover concurrent requests, throttling, caching, aborts, malformed responses and 429 handling.
- Bridge discovery was still requesting up to 4,096 completion tokens per call, despite the operational intent to constrain output and reduce Groq TPM pressure. The request cap is now 512 tokens; tests assert the bounded request.
- Provider orchestration cancellation was also hardened: an external abort now rejects the orchestration race immediately, and OSM throttle waits are abortable.
- These changes are on PR #15 and are not yet CI-verified. GitHub Actions currently reports immediate job failures with no accessible job logs/step details through the connected API. Do not infer that the code tests failed or passed from that incomplete telemetry.
- This incident confirms the primary product risk: source retrieval can silently discard evidence before ranking/opportunity analysis begins. The next quality gate is a labelled multilingual/global real-source corpus and a staging comparison against the current legacy Search API. Production cutover remains blocked on recoverable backup and staging.


## Core intelligence integration — 2026-12-07

- The Railway Worker now loads the tenant-scoped persisted knowledge graph before opportunity discovery, independently of whether new paid knowledge extraction is enabled.
- Opportunity discovery now receives prior opportunities, persisted explicit feedback, and previous lifecycle states instead of empty placeholders. Graph reads are bounded to 500 entities and 1,000 relationships; prior opportunities and feedback are bounded to 100 and 500 records.
- Worker telemetry reports graph availability and the number of entities/relationships loaded. Missing optional graph tables degrade to an empty graph; extraction still requires its separate opt-in, API key, and budget configuration.
- Bridge provider 429 handling now classifies token/request and daily/minute limits from response body text, reads provider reset headers, and records the detected category and cooldown duration. Regression tests cover TPM, RPD, and TPD cases.
- These changes are in draft PR #16. No production API key was added, no paid extraction was enabled, and no production deployment or migration was performed.
- GitHub Actions currently fails before exposing any job steps (runs terminate within seconds with no step records). This is not a passing test result; investigate runner/workflow execution separately before merge.
