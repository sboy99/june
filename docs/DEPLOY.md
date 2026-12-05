# Deploy

June ships as a container image. Compose runs the Scheduler as a service and the CLI as one-shot commands. For day-two operation (logs, exit codes, failing Jobs, restore, upgrade) see the [runbook](RUNBOOK.md).

## Build

```
docker build -t june:local .
docker run --rm june:local        # june 0.1.0 ready (persona: <n> chars)
```

The image is multi-stage, runs as the non-root user `june` (uid 10001), and has `ENTRYPOINT ["june"]` with no default command, so the subcommand comes from the caller.

## Configure

```
cp deploy/.env.example .env
```

Edit `.env`: set `JUNE_LLM_MODEL` and `JUNE_LLM_API_KEY` for a real provider. The root `.env.example` documents every setting; `deploy/.env.example` lists only those an operator sets. Without a `.env`, compose still validates and June runs on the mock provider.

The image fixes `JUNE_PERSONA_PATH=/app/persona/SOUL.md`, `JUNE_DATA_DIR=/data`, `JUNE_WORKSPACE_DIR=/workspace` and `JUNE_SANDBOX_BACKEND=local`. Do not override them in `.env`.

## Run the Scheduler

```
docker compose up -d scheduler
docker compose logs -f scheduler
docker compose stop scheduler     # SIGTERM, graceful shutdown, exit 0
```

The service restarts unless stopped.

## One-shot commands

The `june` service is in the `cli` profile, so `up` does not start it.

```
docker compose run --rm june ask "What is on my plate today?"
docker compose run --rm june chat
docker compose run --rm june jobs --help
```

These share the same image and volumes as the Scheduler.

## Volumes and backup

- `june-data` mounted at `/data`: the stores (Jobs, Episodes, Facts).
- `june-workspace` mounted at `/workspace`: files tools may read and write.

Both are owned by the non-root user. Compose prefixes volume names with the project name (the directory name by default), so the volume is usually `<project>_june-data`; check with `docker volume ls`. Back up a volume by archiving it from a throwaway container:

```
docker run --rm -v <project>_june-data:/data -v "$PWD":/backup alpine tar czf /backup/june-data.tgz -C /data .
```

Stop the Scheduler first for a consistent copy. The [runbook](RUNBOOK.md#back-up-and-restore) also covers restore.

## Sandbox trade-off

`run_command` normally runs in a Docker sandbox. Inside the container there is no Docker socket (mounting it would hand the container the host), so the image sets `JUNE_SANDBOX_BACKEND=local`. The container is the isolation boundary: commands run as the `june` user, limited to the container filesystem and the two volumes. This is the weaker backend chosen explicitly in ADR 0014; it limits the environment but does not isolate commands from each other or from the data volume.

With the local backend `run_command` runs as the same user as the june process. It can read that process's environment (including `JUNE_LLM_API_KEY`, for example via `/proc/<pid>/environ`) and has unrestricted outbound network. Anyone who can steer the Agent into `run_command` can reach both, so treat the key as exposed to that user. See ADR 0014.

## Secrets

- Keep keys in `.env` on the host. `.env` is git-ignored and excluded from the image by `.dockerignore`.
- Never bake keys into the image or pass them as build args.
- `docker compose config` prints resolved values, including secrets; do not paste its output into tickets or logs.
- Rotate any key that has been exposed.

## CI

`ci.yml` builds the image and boots it on the mock provider in the `docker` job. `evals.yml` runs `make eval` nightly and on demand when the `JUNE_LLM_API_KEY` secret is set; it never runs on pull requests.
