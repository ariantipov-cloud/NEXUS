# NEXUS Node API deployment runbook (staging only)

Status: preparation document. This is **not** approval to create a Railway service, change production variables, run migrations, or deploy.

## Target topology

- Keep the existing legacy Search API service unchanged.
- Create a separate Node API service only after an explicit release decision.
- Repository: `ariantipov-cloud/NEXUS`.
- Root directory: `/backend`.
- Dockerfile: `backend/Dockerfile`.
- Start command override: `npm run start:api` (the Dockerfile default is the Worker command).
- Health check path: `/health`.
- Application port: Railway-provided `PORT`, default 3000.
- Do not attach a persistent volume to this stateless API service.
- Use the existing PostgreSQL service via its private connection string; never copy a database URL into source code or logs.

## Required runtime variables

Set only through Railway's secret-variable interface:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `NEXUS_INTERNAL_TOKEN` | Protects the compatibility `/api/search` endpoint |
| `NEXUS_AUTH_SECRET` | HS256 JWT signing and verification secret, at least 32 bytes |
| `NEXUS_AUTH_ISSUER` | Exact JWT issuer |
| `NEXUS_AUTH_AUDIENCE` | Exact JWT audience |
| `NEXUS_LOGIN_SECRET` | Owner-only login secret, at least 32 bytes |

Optional:
- `NEXUS_AUTH_MODE=hs256` (default; do not select JWKS unless a real JWKS issuer is configured).
- `NEXUS_OWNER_USER_ID=nexus-owner` (default tenant subject).
- `NEXUS_MTPROTO_URL` and `NEXUS_CONNECT_KEY` only when the separate MTProto service is confirmed reachable and authorized.
- `PGSSLMODE=disable` only for an explicitly verified private-network configuration that requires it; otherwise retain TLS.

Never put secret values in GitHub issues, commits, build args, health checks, or screenshots.

## Pre-deployment gates

1. Latest PR head CI passes: unit/regression tests, syntax checks, deterministic benchmarks, PostgreSQL/API integration smoke.
2. Reconcile the exact production schema against all 11 migration files, including columns, indexes, constraints, extensions, foreign keys, and migration checksums. A structural audit alone is not proof of DDL equivalence.
3. Confirm a restorable database backup with a successful restore drill. A scheduled backup or a snapshot existing is not enough.
4. Review the migration plan against the live database in read-only mode. No automatic baseline of an untracked schema.
5. Obtain explicit release approval before any production migration or Railway service/variable change.
6. Deploy as a separate service; do not replace or retarget the legacy Search API.
7. Verify `GET /health`, owner login, authenticated profile read/write, intention create/pause, and tenant-scoped API behavior.
8. Only after API smoke tests pass, plan a controlled Worker release and verify that the Worker loads the owner profile and active intentions.
9. Verify the end-to-end journey with real source links and evidence persistence. A successful health check is not proof of discovery quality.

## Rollback

- Leave the legacy Search API and Worker deployment untouched during the first API staging rollout.
- If the new API fails smoke tests, stop/rollback only the new API service.
- Do not roll back or alter the shared database schema as an API rollback shortcut.
- Preserve deployment logs and the exact tested commit SHA.

## Current known blockers

- Production Search API is a separate legacy Bun service; this Node API is not a drop-in replacement.
- The new API requires the profile, intention, rate-limit, opportunity, evidence, and knowledge schema to be ready. It fails closed when required tables/columns are missing.
- The production schema was previously inspected read-only; do not infer that the current branch's migration ledger or schema is identical without a fresh, environment-specific reconciliation.
- Owner-only HS256 login is a single-owner pilot path, not a public multi-user identity provider.
- No deployment or migration is authorized by this document.
