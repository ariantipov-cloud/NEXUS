# Opportunity concept engine

## Stage 4: convert intersections into testable business concepts

`opportunity-concept-engine.mjs` converts an evidence-backed candidate into a
structured product/business hypothesis. It identifies the demand-side problem,
supply-side capability, likely delivery format, target audience, potential value
drivers, a pricing-model hypothesis, a narrow MVP, go-to-market entry, validation
experiments, and risks.

Every claim carries its supporting signal IDs and a confidence label. Audience
metadata is preferred; if absent, the engine infers a broad audience from the
demand-side domain and explicitly marks that inference. Delivery format is derived
from the capability-side text (API, platform/workflow, service, or narrow pilot).

The engine does not invent market size, revenue, pricing levels, profitability,
or customer willingness to pay. When pricing evidence is absent, business-model
output is explicitly marked as an unvalidated hypothesis. The product concept
remains `hypothesis_only` even when the underlying opportunity passes the normal
evidence validation pipeline.

The opportunity engine attaches the concept to the opportunity and its hypothesis
intelligence payload, adds an explanation entry, and reports the number of generated
concepts in diagnostics.
