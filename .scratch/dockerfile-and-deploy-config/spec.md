# Dockerfile and deploy config (SHIP-352)

Status: ready-for-agent
Linear: SHIP-352 (P7.4)

## Problem Statement

June can only be run from a source checkout with `uv`. There is no image, no compose file, and CI never builds a container or runs the behavior evals (SHIP-351 deliberately left them out).

## Solution

A multi-stage Dockerfile, a `compose.yaml`, a deploy doc with config example, and two separate CI jobs: `docker` (build and boot smoke test on PRs) and `evals` (own workflow, manual and nightly, secret-gated). No change under `src/june`.

## User Stories

1. As an operator, I want a container image, so I can run June without installing Python and uv.
2. As an operator, I want a compose file that runs the Scheduler as a long-running service, so Jobs fire without a terminal.
3. As an operator, I want one-shot `docker compose run june ask ...` and `chat`, so I use the same image and data volume interactively.
4. As an operator, I want a documented env file for deploys, so I know which settings and secrets to supply.
5. As a maintainer, I want CI to build the image and prove it boots, so a broken Dockerfile fails the PR.
6. As a maintainer, I want the evals to run on a schedule or on demand against a real model, without slowing or breaking PR checks.

## Implementation Decisions

- `Dockerfile`: multi-stage. Builder uses `ghcr.io/astral-sh/uv` on `python:3.12-slim`, `uv sync --frozen --no-dev` into `/app/.venv`. Final stage `python:3.12-slim`, copies `.venv`, `persona/`, runs as a non-root user, `ENTRYPOINT ["june"]`, no default command (bare `june` prints the readiness line, which is the smoke test).
- Image env defaults: `JUNE_PERSONA_PATH=/app/persona/SOUL.md`, `JUNE_DATA_DIR=/data`, `JUNE_WORKSPACE_DIR=/workspace`, `JUNE_SANDBOX_BACKEND=local` (the container is the isolation boundary; no docker socket is mounted; the weaker backend is an explicit choice documented per ADR 0014). `/data` and `/workspace` are volumes owned by the non-root user.
- `compose.yaml`: service `scheduler` (`command: ["scheduler"]`, `restart: unless-stopped`) and service `june` (profile `cli`, so `up` does not start it; used with `docker compose run --rm june ask ...`). Both share named volumes `june-data` and `june-workspace`, read config from `env_file: .env` (required: false so config validates without it).
- `.dockerignore` excludes `.git`, `.venv`, `.env*` (except `.env.example`), caches, `.june`, `.scratch`, `evals/results`, tests, docs.
- `deploy/.env.example`: deploy-oriented env file (real provider placeholders, container paths, secrets left empty, comments). The root `.env.example` stays the source of truth for every setting; the deploy file only lists those an operator sets.
- `docs/DEPLOY.md`: build, configure, run scheduler, run one-shot commands, volumes and backup, the local-sandbox trade-off, secrets handling. Linked from README.
- CI: `ci.yml` gains a separate `docker` job (build with Buildx, load, run `docker run --rm <image>` on mock provider and assert the `ready` line, `docker compose config -q`). `check` job unchanged. New `.github/workflows/evals.yml`: `workflow_dispatch` plus nightly `schedule`, job `evals` runs `make eval` with secrets `JUNE_LLM_API_KEY`, and repo variables `JUNE_LLM_PROVIDER`/`JUNE_LLM_MODEL`/`JUNE_LLM_BASE_URL`; skips (job-level `if`, not failure) when the key secret is absent; uploads `evals/results/` as an artifact. Never triggered by pull requests.
- No new ADR: the only architectural choice (local sandbox in container) follows ADR 0014's existing option. Glossary: no new domain term.

## Testing Decisions

Verified by running it: `docker build`, boot smoke test on the mock provider, `docker compose config`, a scheduler container starting and exiting cleanly on SIGTERM. Workflow YAML is parsed for validity. No Python unit tests (no code under `src/june` changes). `make check` must still pass.

## Out of Scope

Registry publishing, Kubernetes/Helm, running evals on PRs, any `src/june` change, image signing, multi-arch builds.

## Acceptance Criteria

1. `docker build .` succeeds; `docker run --rm <image>` on the mock provider prints the readiness line and exits 0.
2. The container runs as non-root.
3. `docker compose config` validates; `docker compose up scheduler` starts the Scheduler and stops cleanly.
4. `ci.yml` has a `docker` job separate from `check`; `evals.yml` is separate, manual and nightly, secret-gated.
5. `docs/DEPLOY.md` and `deploy/.env.example` exist; README links the doc.
6. `make check` passes.

## Decisions

- One ticket: image, compose, docs and CI jobs ship together and the CI jobs verify the image.
- Chose a bare `ENTRYPOINT ["june"]` so compose and `docker run` pick the subcommand.
- `evals.yml` uses a small `gate` job that exposes whether `JUNE_LLM_API_KEY` is set as an output; the `evals` job gates on it with a job-level `if` (secrets are not readable in a job-level `if` directly).
- Builder installs with `uv sync --frozen --no-dev --no-editable` so the final stage needs only `.venv`; `README.md` is copied into the build stage because `pyproject.toml` declares it as the readme.
- CI `docker` job also asserts non-root (`id -u != 0`). Compose declares `image: june:local` alongside `build: .` so both services share one build.
- Compose uses a YAML anchor for shared settings; `.dockerignore` also excludes `.github`, `.serena`, `.claude`, `workspace`.

## Review 1

Found: 0 blockers, 2 should-fix, 5 nits.

Should-fix (ticket 02):
1. `evals.yml`: a missing repo variable expands to an empty string, so `JUNE_LLM_PROVIDER=""` fails Settings validation after the gate passes. Decided: default the provider to `openai` in the workflow.
2. `docs/DEPLOY.md` sandbox section understates exposure: local commands share the june uid (can read `/proc/1/environ` with the API key) and have unrestricted outbound network. Decided: state both explicitly.

Nits (not ticketed, listed in PR): unpinned uv/base image; no `permissions: contents: read` in workflows; `grep -q` after `echo` pipe under pipefail; deploy `.env.example` boots only after the key is set (needs a note); `deploy/` not in `.dockerignore`.

Spec unchanged; code only.

## Review 2

Found: 0 blockers, 0 should-fix, 6 nits (round 1 nits stand, plus: DEPLOY.md claims the scheduler logs a graceful shutdown but a short run printed no logs). Round 1 fixes confirmed. Decided: no further ticket; nits listed in the PR.
