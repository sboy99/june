# Final docs pass and runbook (SHIP-353)

Status: ready-for-agent
Linear: SHIP-353 (P7.5)

## Problem Statement

The docs lag the code. README still says "Phase 0 is an empty, bootable skeleton". CONTRIBUTING predates the `domain/application/adapters` layout and the interfaces package. ARCHITECTURE has no at-a-glance status of what is built. There is no runbook for operating June after deploy.

## Solution

A docs-only pass: rewrite README so a fresh clone builds and runs from it alone, add a module status table to ARCHITECTURE, refresh CONTRIBUTING, and add `docs/RUNBOOK.md` for operating and troubleshooting. No change under `src/june`.

## User Stories

1. As a new developer, I want to clone, follow the README, and have June boot and `make check` pass, with no outside help.
2. As a new developer, I want to know how to try June on the mock provider and then on a real one.
3. As a reader, I want a status table in ARCHITECTURE, so I see what is built and which ADR governs it.
4. As a contributor, I want CONTRIBUTING to describe the current layout, contracts and workflow.
5. As an operator, I want a runbook for starting, stopping, observing, backing up and troubleshooting June.

## Implementation Decisions

- `README.md`: what june is; prerequisites (Python 3.12, uv, optional Docker); quickstart (clone, `uv sync`, `python -m june`, `make check`); mock vs real provider (`JUNE_LLM_*`, pointing at `.env.example`); CLI usage (`ask`, `chat`, `jobs`, `scheduler`, exit codes link); Docker path (link DEPLOY); docs index (ARCHITECTURE, GLOSSARY, ADRs, DEPLOY, RUNBOOK, CONTRIBUTING).
- `docs/ARCHITECTURE.md`: add a "Status" section with a module table (module or interface, status done/partial/not built, what ships, ADR) built from `src/june/` as it is, plus a short "not built yet" list. Fix only the claims that are now stale.
- `CONTRIBUTING.md`: current layout (ADR 0021, 0022), the five contracts and `make arch`, `make eval` (not in `make check`), spec/ticket workflow under `.scratch/`, commit format. Fix grammar. Keep it short.
- `docs/RUNBOOK.md` (new): start/stop the Scheduler (link DEPLOY), reading logs (`run_metrics`, `span` lines, `trace_id`), exit-code triage (ADR 0019 table), budget exceeded and safety denied, stuck or failing Jobs (`june jobs`), backup and restore, key rotation, upgrade and rollback. Link DEPLOY.md, do not repeat it. Only claims verified against the code or by running the command.
- Glossary: add entries only for terms the runbook introduces that are missing.
- No new ADR.

## Testing Decisions

Walk the README from a fresh `git clone` into the scratchpad: run every command it lists. Run RUNBOOK commands that can run locally (`june --help`, `june jobs ...`, mock `ask`). Docker commands run if Docker is available, otherwise marked untested. Check relative links resolve. `make check` passes.

## Out of Scope

Code or behavior changes, new ADRs, rewriting DEPLOY.md or GLOSSARY.md, a phase/roadmap table.

## Acceptance Criteria

1. A fresh clone builds and runs using only the README.
2. Every command in README and RUNBOOK was run, or is flagged untested.
3. The status table matches the modules in `src/june/`.
4. `docs/RUNBOOK.md` exists and is linked from README and DEPLOY.
5. No dead relative links across the four docs.
6. `make check` passes.

## Decisions

- One ticket: four docs that cross-link and are verified together.
- Status table is per module/interface, not per roadmap phase (user choice).
- Runbook is its own file, operate plus troubleshoot (user choice).
- README uses `uv run python -m june`: in a fresh clone bare `python` is not on PATH until `.venv` is activated.
- DEPLOY's backup snippet used the literal volume `june-data`; compose names it `<project>_june-data`. Fixed with a note (a stale claim, not a rewrite of DEPLOY).
- Status table marks `memory`, `safety` and `llm` as partial: `Forget` is built but never called, no `Judge` or `Approver` adapter is wired, and there is no non-OpenAI-compatible Chat model adapter.
- CONTRIBUTING size limits now match ARCHITECTURE (50 lines, 800 lines) instead of the stale 40 and 300.
- No new Glossary entries: the runbook introduces no term missing from it.

## Review 1

Found: 0 blockers, 0 should-fix, 2 nits. Docs claims spot-checked against src/, CLI and ADRs; links resolve; status table matches modules; no secrets.

Decided: no review ticket (nits only). Applied both nits directly: RUNBOOK names the Tool gate's `tool gate denied <name>: <reason>` form; README notes the mock echo assumes no `.env`.

Changed: `docs/RUNBOOK.md`, `README.md` (one line each). Confirmed the default Budget claim (`Budget()` in `runtime/application/loop.py:59`).
