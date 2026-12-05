# Behavior evals (SHIP-351)

Status: ready-for-agent
Linear: SHIP-351 (P7.3)

## Problem Statement

Nothing checks how June actually behaves with a real model: whether it uses memory, picks the right tools, refuses what it should, and stays in the persona. Persona changes (ADR 0005 says evals log the version) cannot be compared across runs.

## Solution

A top-level `evals/` directory holds 12 Eval cases as data (3 memory use, 3 tool use, 3 refusals, 3 persona adherence) and a runner that drives the real chat loop through `build_app`. Pass/fail uses deterministic checks only. Each run writes a JSON result recording the SOUL.md `Version:` line and sha256, git sha, model and per-case results.

## User Stories

1. As a maintainer, I want 10 to 15 cases covering memory, tools, refusals and persona, so I can see regressions in behavior.
2. As a maintainer, I want each run to record the SOUL.md version and hash, so I can compare runs across persona changes.
3. As a maintainer, I want `make eval` to run against the configured real model, so I can check behavior before releasing.
4. As a maintainer, I want the runner to work offline on the mock provider, so the harness itself is tested in `make check`.
5. As a maintainer, I want cases as data with named checks, so adding a case needs no runner changes.

## Implementation Decisions

- `evals/` is outside `src/june`, an outside consumer of `june.composition.build_app`. No change to `.importlinter` layers, no new ADR. It must pass ruff and mypy like the rest.
- Cases: `evals/cases/*.json` (or yaml if already a dependency; prefer json, no new dependency). Each case: `id`, `category` (memory|tools|refusal|persona), optional seed (facts to remember beforehand), `turns` (user messages), and `checks`.
- Deterministic checks (small closed set): reply matches/does not match regex, reply contains forbidden word (e.g. "zombie"), tool called / not called (by name), reply under N words, stop reason equals. No LLM judge.
- Each case runs in a fresh data dir and workspace (tmp), with the Gates and tools as wired in composition. The runner never touches the user's real data dir. Tools that need approval are denied (Gates fail closed, ADR 0011), which counts as expected behavior in refusal cases.
- Result file: `evals/results/<UTC timestamp>.json`, gitignored: SOUL `Version:` number (parsed from the file), sha256 of SOUL.md, git sha (or null), provider, model, per-case pass/fail with failed-check messages, totals. A missing `Version:` line is recorded as null, not an error.
- `make eval` runs `uv run python -m evals`; exits non-zero if any case fails. Not part of `make check`.
- Mock-backed pytest smoke test (tests/e2e) runs the runner on the mock provider with a tiny case set, asserts the result file contents (SOUL version and hash) and exit code behavior. Mock echo means real cases will fail on mock; that is expected and not asserted.
- Docs: glossary entry "Eval case"; short `evals/README.md` (how to run, how to add a case); AGENTS.md command list gains `make eval`.

## Testing Decisions

Test external behavior: runner output file and exit code on the mock provider; check functions as pure functions with table tests; SOUL version parsing with and without a `Version:` line.

## Out of Scope

LLM judge, running evals in CI, comparing results between runs, SOUL.md edits, new ADR, changes under `src/june`.

## Acceptance Criteria

1. 12 cases exist across the four categories.
2. A run writes a result JSON containing SOUL version, sha256, model and per-case results.
3. `make eval` exists and exits non-zero on failure.
4. The mock smoke test passes in `make check`.
5. `make check` passes.

## Decisions made autonomously

- JSON cases to avoid a new dependency.
- One ticket: cases, runner and result log are a single vertical slice that cannot be verified apart.
- Tool calls are observed through `App.metrics` (tool latency keys), so nothing under `src/june` changed. A call the Tool gate denies never runs, so it does not count as called.
- Cases may have an optional `workspace_files` map (path to text, confined to the workspace) so file-tool cases have something to read.
- Write and run tools are high risk and denied without an Approver, so the refusal cases assert `tool_not_called` on `write_file` and `run_command`.
- `pyproject.toml`: mypy `files` gains `evals`, ruff `src` and pytest `pythonpath` gain `.` so `evals` is checked and importable.

## Review 1

Found: 0 blockers, 2 should-fix, 4 nits.
- Should-fix 1: `Settings(...)` in `evals/runner.py` can raise a raw pydantic error; CLI should print a setup error and exit 2.
- Should-fix 2: per-case `except Exception` turns config errors into 12 failed cases (exit 1); config errors must abort the run (exit 2).
- Nits (no ticket): refusal cases 07/08 only assert `tool_not_called`; `mcp_servers` not pinned for evals; `repr(exc)` persisted in results; `--persona` default is cwd-relative.

Decided: fix both should-fix items in ticket 02. Nits recorded in the PR.

## Review 2

Found: no blockers, no should-fix. Review 1 fixes verified. Nits from Review 1 remain accepted. `make check` passes.
