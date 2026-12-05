# NEXUS

NEXUS is a personal opportunity-discovery system. It builds a useful context from interests and active intentions, observes permitted sources, identifies and ranks relevant opportunities, explains each match, and learns from user feedback.

## Repository layout
- `backend/` — search/discovery core, provider adapters, authenticated API, PostgreSQL repositories, bounded worker, SQL migrations, tests, and the native Android client scaffold.
- `docs/` — architecture, provider evaluation, and engineering status.

## Free-first principle
The MVP must remain useful without paid AI APIs. Paid providers are optional, explicit quality upgrades; retrieval and deterministic fallback remain functional without them. API keys stay server-side.

## Local backend checks
Requires Node.js 20 or newer. From `backend/`:

```bash
npm test
npm run check
npm run benchmark
```

The benchmark is synthetic regression coverage, not evidence of live-web relevance. Live quality must be measured on a manually labelled Russian/English corpus.

## Android client status
The native Kotlin/Jetpack Compose client is a scaffold with local demo data. It is not connected to the production API and is not a Play Store release. Build and device validation are pending.

## Production safety
Do not deploy this workspace over the current Railway service until production source has been recovered or replaced through a reviewed staging deployment. Do not apply SQL migrations to production without a verified backup and rollback plan. No paid provider spend or infrastructure upgrade without explicit approval.
