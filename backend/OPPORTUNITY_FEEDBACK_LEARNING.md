# Opportunity feedback and preference learning

## Stage 7: close the feedback loop

Opportunity feedback is stored per authenticated tenant in
`nexus_opportunity_feedback`. The API accepts a bounded feedback type and optional
reason tags: demand, buyer, evidence, feasibility, timing, novelty, market, commercial,
risk, and competition. The service verifies ownership before writing anything and
stores only allow-listed feature tags plus the user's note. Free-text notes are kept
for human context and are not fed into the learning model.

During discovery, the service loads only that tenant's recent feedback. The model
learns bounded feature weights from positive and negative labels with a prior, then
applies those weights to matching candidate features. Dimension tags are matched to
observable candidate properties, such as strong evidence, direct buyer identification,
feasibility, timing, novelty, pricing proof, risk, and competitive pressure.

The learned adjustment is small and bounded. It influences both the legacy candidate
score and the final commercial rank; the rank breakdown records the adjustment and
matched features. The engine reports how many candidates actually received a learned
adjustment.

Privacy setting `allowProfileLearning=false` prevents feedback reads and model
training. Feedback remains tenant-scoped, reason tags are allow-listed at both API
and service boundaries, and no feedback from another user enters the model.

This is lightweight per-user preference adaptation, not a general machine-learning
model trained across customers. It changes ranking preferences; it does not rewrite
facts, evidence, or source confidence.
