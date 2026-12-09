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

## Docker Compose

`compose.yaml` runs the API and worker on one Docker host (ADR-0011). Images: `apps/{api,worker,cli}/Dockerfile`, built from the repo root; Sandbox images: `deploy/sandbox`.

First run:

1. In `.env`, set the model variables and, for Compose, `HOST_UID`, `HOST_GID` (`id -u`, `id -g`), `DOCKER_GID` (Linux: `stat -c %g /var/run/docker.sock`; Docker Desktop: `0`) and `JUNE_HOST_DIR` (absolute path of your June home).
2. `docker compose --profile sandbox-images build` builds the two Sandbox images.
3. `scripts/compose-preflight.sh` checks `.env`, creates the June home folders and proves the Docker daemon sees `JUNE_HOST_DIR`. On Docker Desktop the folder must be under a shared path.
4. `docker compose run --rm cli token create` prints an API token once. The API listens on `0.0.0.0` in its container and refuses to start without a token. Save it to `<JUNE_HOST_DIR>/api-token` (mode 600) for the CLI.
5. `docker compose up -d --build`. The API is on `127.0.0.1:${PORT:-3000}`, never on the network.

Where data lives: workspaces and Skills are in `JUNE_HOST_DIR` on your disk, so files a Tool writes show up there. `june.db`, snapshots, traces and metrics are in the `june-state` volume (SQLite WAL is not safe on a macOS bind mount). Back up the database with `docker run --rm -v june_june-state:/state -v "$PWD":/out alpine cp /state/june.db /out/` while the stack is stopped, or with `docker compose run --rm cli export`.  Migration snapshots are in the same volume under `snapshots/`; to restore one, copy it over `june.db` with the stack stopped.

Other commands: `docker compose run --rm cli` (REPL), `docker compose --profile seed run --rm seed` (sample data), `docker compose logs -f worker`. Container logs rotate at 14 files of 10 MB.

## CI and releases

`ci.yml` checks every pull request. `docker.yml` builds each image on pull requests, fails when an image passes its size budget (api 260 MB, worker 290 MB, cli 220 MB, sandbox 150 MB) or cannot load `sqlite-vec`, and on `main` and `v*` tags pushes multi-arch images to `ghcr.io/sboy99/june-<name>`. `release.yml` creates the GitHub release for a tag.

`nightly.yaml` runs test coverage (thresholds in `bunfig.toml`) and the live evals through `compose.yaml` plus `compose.evals.yaml`; it needs the `JUNE_LLM_*` and `JUNE_EMBED_*` repository secrets and opens a "Nightly evals failed" issue on failure.
