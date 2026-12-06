# Database migration rollout

NEXUS migrations are additive and numbered in execution order. The migration runner is intentionally separate from server startup: deploying the API or worker must not silently mutate the production database.

## Commands

- `npm run migrate:check` connects to PostgreSQL, verifies prerequisites and checksums, and prints the pending migration plan. It does not write to the database.
- `npm run migrate:apply` explicitly applies pending migrations. It requires `DATABASE_URL` and sets the opt-in flag `NEXUS_APPLY_MIGRATIONS=true` for that command only.

## Safety behavior

- A PostgreSQL advisory lock prevents two migration processes from running at once.
- Every migration is recorded in `nexus_schema_migrations` with a SHA-256 checksum.
- A changed checksum or an unknown migration already in the ledger stops the run.
- Each migration and its ledger insert run in one transaction. A failed migration is rolled back.
- Migration 002 depends on the legacy `nexus_demo_users` and `nexus_demo_interests` tables. The runner checks both before creating the ledger or applying any migration and aborts without writes if either is absent.
- The runner does not create a database backup and does not enable row-level security. Those remain explicit rollout requirements.

## Production rollout gate

Do not run `migrate:apply` against production until:
1. A current, restorable database backup has been verified.
2. `migrate:check` has been reviewed and the expected pending list is understood.
3. The legacy prerequisite tables and current worker/API dependencies have been confirmed.
4. The application deployment and migration window are coordinated.

After migrations, verify `assertNexusSchema`, tenant-isolation tests, API health, and worker ingestion before exposing the new API to users.

## Current production blocker (verified 2026-12-06)

The Railway Postgres service currently reports point-in-time recovery disabled and no volume backup schedules. Do not apply the migration set to that production database until a restorable backup is available and verified. This is a release gate, not a cosmetic warning.
