# Cross-domain intersections

## Stage 3: discover intersections, not coincidental trends

`cross-domain-intersections.mjs` composes signals into connected evidence groups.
A group is eligible only when it contains at least three observations, at least three
distinct publisher identities, and at least two industry/domain labels. Publisher
identity prefers the publisher domain and canonical URL host; provider aliases do not
count as separate publishers when the publisher is known.

Pairwise links require semantic evidence: a shared entity, a tenant knowledge-graph
relationship, or meaningful normalized-token overlap. Time proximity only adjusts
the score and enforces a maximum time gap; it never creates a link by itself.
Directed knowledge-graph relationships are followed only in their stated direction,
while explicitly undirected relationships may be traversed either way.

Connected groups are scored using pair-link strength, graph density, publisher
independence, domain diversity, temporal coherence, cross-macro-domain distance, and
whether the group contains both demand and capability signals. The result retains
the exact signal IDs, source publishers, domain labels, demand/supply roles, pair
links, shared entities, recurring motifs, and per-source evidence.

The candidate generator converts qualifying intersections into normal
`cross_domain` opportunity candidates. They pass through the same validation,
risk, evidence-coverage, lifecycle, and opportunity-DNA stages as other candidates.
This does not assert that a business opportunity exists: it produces a ranked,
testable hypothesis with explicit counter-hypotheses and next validation actions.

### Guardrails

- Minimum three distinct publishers and two domains.
- Maximum 90-day observation age and 60-day group span by default.
- Maximum 300 input signals per intersection pass.
- Time-only coincidences and single-publisher syndication are rejected.
- Source independence is approximated from publisher identity; it is not a guarantee
  that publishers are editorially independent.
