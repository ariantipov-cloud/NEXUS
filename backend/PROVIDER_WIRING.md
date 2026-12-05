## Budget ledger and composition

`postgres-provider-budget.mjs` implements atomic per-user daily and monthly budget reservations in integer micro-USD (1 unit = $0.000001). Apply migration 005 before using it. Configure per-provider request estimates and a token-aware AI estimator using the vendor's current pricing. A paid provider without a cost estimate is not called. `provider-stack.mjs` composes PostgreSQL config/metrics stores, the control plane and executable search runtime. The application still injects a separate admin authenticator.
