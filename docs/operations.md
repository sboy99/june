# Operations

## Migration snapshots and restore

Before applying pending migrations, `MigrationRunner` (in `src/store`) copies june.db with `VACUUM INTO` to `snapshots/june-before-<first pending migration>.db`, in a `snapshots/` folder beside the database (`.june/data/snapshots/` by default). It does so only when the database already has applied migrations and at least one is pending. The newest 3 are kept.

To restore after a bad migration:

1. Stop the api and the worker.
2. Move the broken database away: `mv .june/data/june.db .june/data/june.db.broken` (also move `june.db-wal` and `june.db-shm` if present).
3. Run `bun run restore`. It copies the newest snapshot to the configured `JUNE_DB_PATH`. Pass `--snapshot <file>` to pick an older one, or `--db <path>` to restore elsewhere. It refuses to overwrite an existing file.
4. Fix or revert the migration, then start the apps. Opening the restored file applies any migrations it is still missing, and takes a new snapshot first.

A snapshot holds the data as of the moment before the migration, so anything written after that is lost on restore.

## Metrics

Each process appends its metrics to a JSONL file (`.june/data/metrics.jsonl` for the api, `worker-metrics.jsonl` for the worker), one line per measurement. There is no dashboard.
