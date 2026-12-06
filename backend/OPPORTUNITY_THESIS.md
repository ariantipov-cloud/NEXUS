# Opportunity thesis formulation

## Stage 4: turn intersections into falsifiable commercial hypotheses

The opportunity engine now attaches an `opportunity-thesis-v1` object to each validated
candidate. It does not manufacture a market-size estimate or pretend that attention
equals revenue. The thesis separates:

- **Buyer and end user:** uses explicit source fields when available; otherwise only
  makes a labeled domain-level inference.
- **Problem and solution:** prefers explicit problem/solution fields, then labeled
  demand/capability-type inference. Unknowns remain null.
- **Value mechanism:** states what must be tested rather than claiming unmeasured ROI.
- **Why now:** uses observation timestamps and an existing temporal forecast, if present.
  It distinguishes recency from acceleration.
- **Commercial model:** retains observed pricing, revenue, competitors and channels.
  Subscription, usage-based and service fees are shown only as unvalidated hypotheses
  when there is no pricing evidence.
- **Evidence:** each supporting or contradictory signal retains its ID, publisher,
  URL and timestamp.
- **Validation experiments:** problem interviews, narrow solution pilots and
  willingness-to-pay tests each include a method, success metric and evidence needed.

Thesis confidence is a completeness indicator over identified problem, solution,
buyer, source diversity and evidence coverage, reduced by contradictory signals. It
is not a probability of business success.

The engine attaches the thesis to the top-level opportunity and the legacy
`hypothesis.commercialThesis` field for compatibility. It also exposes thesis
confidence and missing commercial evidence counts in dimensions and adds a
`commercial_thesis` explanation with evidence references.
