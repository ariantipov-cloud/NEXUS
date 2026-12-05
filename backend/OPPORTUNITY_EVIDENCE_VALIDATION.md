# Opportunity evidence validation

## Stage 5: verify the hypothesis, not just the pattern

`opportunity-evidence-assessment.mjs` classifies every candidate observation as
supporting, contradicting, or neutral. Explicit polarity metadata takes precedence
over language heuristics. Structured commercial proof (paid pilots, purchases,
contracts, waitlists, revenue, customer interviews, working prototypes, deployments,
and repeat usage) is distinguished from generic positive wording.

The assessment retains signal ID, publisher identity, polarity, strength, proof type,
URL, timestamp, and detected barriers. It separately counts demand proof,
feasibility proof, independent supporting publishers, and independent contradicting
publishers. Reposted articles from the same publisher host do not create independent
corroboration.

The standard validator now uses evidence quality, supporting-source diversity,
contradiction strength, direct demand/feasibility proof, and detected barriers in
its dimensions and risk calculation. A candidate cannot be marked validated unless
at least two independent publishers provide supporting evidence. Contradictory
signals remain visible and contribute to risk; they are not silently discarded.

This remains a heuristic evidence assessment. It does not replace source verification,
human review, customer interviews, or a real commercial pilot. Publisher-domain
diversity is only a proxy for independence.
