# PostgreSQL restore drill

This is a destructive operation against the target database: `pg_restore` writes the archive contents. It must only ever target a disposable PostgreSQL database.

## Required environment

Set these only on an isolated one-off runner, never on the production Worker:

- `NEXUS_RESTORE_SOURCE_DATABASE_URL`: source database URL, used only to identify and reject the source database.
- `NEXUS_RESTORE_TEST_DATABASE_URL`: URL of a separate disposable test database. Its database name must contain a delimited `test`, `restore`, `drill`, or `disposable` token.
- The five R2 variables already used by the backup worker: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_ENDPOINT`.

The source and target URLs must be supplied explicitly. The target database name must differ from the source database name, even if the URLs use different hosts. Credentials are never printed.

## Run

From `backend/`, run:

```sh
npm run backup:restore-drill
```

The drill selects the daily archive for the current UTC date. It downloads the object from R2, checks the content length and SHA-256 against the object's `sha256` metadata, and writes the archive to a temporary local directory. New backups persist this SHA-256 metadata when uploaded.

Before invoking `pg_restore`, the drill connects to the target and verifies its database identity and that it contains no user relations or extra schemas. It then runs:

```sh
pg_restore --exit-on-error --no-owner --no-privileges --dbname "$NEXUS_RESTORE_TEST_DATABASE_URL" <archive>
```

After restoration it verifies:
- public base tables exist;
- PostgreSQL constraints exist;
- the core control table `public.nexus_observations` exists and contains at least one row;
- the restored database name and extension count.

The verification report includes table count, constraint count, and the control-data check. The temporary archive is deleted on exit.

## Safety boundaries

- Never set the target URL to the production `DATABASE_URL`.
- Never run this from the production Worker or attach production credentials to the restore runner.
- Do not point the target at a database containing data. The script fails closed if it is not empty.
- The drill does not create, drop, truncate, or clean a database. Provision an empty disposable database separately.
- The source URL is used for identity comparison only; the drill does not connect to or modify it.
- A successful automated test with mocked storage/PostgreSQL is not proof of a live restore. A real restore drill is complete only after this command succeeds against the isolated disposable Railway test database and the resulting verification report is retained.
- This drill does not authorize schema migrations, production changes, or deployment.

Older R2 objects without `sha256` metadata are rejected. Create a new verified daily backup with the updated Worker before running the drill.

## Acceptance record

After a successful isolated run, retain a redacted record containing:

- UTC completion time and Railway runner deployment ID;
- R2 object key, byte count, and verified SHA-256 (never access keys or signed URLs);
- source and target database names plus hostnames, with credentials removed;
- restored public-table count, constraint count, extension count, and the non-empty `nexus_observations` control-table result;
- final process exit code and the exact code revision used for the drill.

A run is not accepted if any field above is missing, if the archive metadata check is skipped, or if the target identity cannot be distinguished from the source. Keep the report outside the production database and do not attach raw connection strings.
