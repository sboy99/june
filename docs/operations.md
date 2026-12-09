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

## User export and delete

`bun run cli export` (`POST /user/export`) writes one JSON file: `{ userId, exportedAt, sources }` with one key per data source (conversations, memories, schedules, learning, skills, skill_files, workspaces, tool_calls, jobs, inbound). Embeddings and token hashes are left out, and workspaces list file paths only.

`bun run cli delete --yes` (`DELETE /user` with `X-Confirm-Delete: <user id>`) deletes all of it in one SQLite transaction and prints the rows removed per source. A failing source rolls the whole delete back, so a failed delete changes nothing. The audit log keeps its rows with the user id replaced by a Tombstone (a keyed hash), the user's API tokens are removed, and one `user.deleted` audit row is added. Without `--yes`, or with a header that is not the user's id, nothing is deleted.

Delete does not reach log lines, trace and metrics files, migration snapshots or the skills git history. `deploy/README.md` sets the 14-day retention for logs and shows the journald and Docker settings, and lists what to clear by hand.

The Tombstone key is a random secret in `kv` (`audit.tombstone_key`), made on the first delete. Restoring an older snapshot brings back the older key; a delete run before and after a restore can then map one user to two Tombstones.
