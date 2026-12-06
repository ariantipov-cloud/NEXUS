# Opportunity evidence validation

## Stage 5: verify the hypothesis, not just the pattern

`opportunity-evidence-assessment.mjs` classifies every candidate observation as
supporting, contradicting, or neutral. Explicit polarity metadata takes precedence
over language heuristics. Structured commercial proof (paid pilots, purchases,
contracts, waitlists, revenue, customer interviews, working prototypes, deployments,
and repeat usage) is distinguished from generic positive wording.

The assessment retains signal ID, publisher identity, polarity, strength, proof type,
URL, timestamp, and detected barriers. Candidate generation also carries semantically
related contradictory observations into the evidence set, so a negative report cannot
be dropped merely because it is not itself a demand or capability signal. Explicitly
negative reports are excluded from demand/supply extraction while remaining attached
as counter-evidence. It separately counts demand proof,
feasibility proof, publisher domains, and independent supporting/contradicting
source families. Explicit publisher-family metadata (publisherFamily, publisherGroup,
publisherOwner, parentPublisher, sourceFamily, or sourceNetwork) consolidates known
related outlets. Exact copies with the same sufficiently long normalized title and body
are fingerprinted and count as one corroborating item even when hosted on different
domains. Missing source identity is not promoted to independent corroboration.

The standard validator now uses evidence quality, supporting-source diversity,
contradiction strength, direct demand/feasibility proof, and detected barriers in
its dimensions and risk calculation. A candidate cannot be marked validated unless
at least two independent supporting source identities remain after family and exact-copy
consolidation. Domain count is retained separately and cannot substitute for this gate. Contradictory
signals remain visible and contribute to risk; they are not silently discarded.

This remains a heuristic evidence assessment. It does not replace source verification,
human review, customer interviews, or a real commercial pilot. When ownership metadata is absent, distinct domains are only provisional source identities;
exact-copy detection does not catch lightly edited syndication or common ownership. The
system therefore exposes source-domain and independent-source counts separately and
keeps the limitation visible for human review.
