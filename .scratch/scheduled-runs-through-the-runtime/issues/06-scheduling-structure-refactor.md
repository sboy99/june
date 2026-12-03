# Scheduling structure refactor

Status: ready-for-agent
Blocked by: none (01-05 are resolved)

Spec: ../spec.md. ADR 0018. Origin: Standards review of the integration branch for SHIP-346; these three findings were skipped as judgement calls.

No behaviour change. Every existing test must pass unmodified, apart from import paths and constructor call sites. Do the three steps as separate commits, in this order, running `make check` after each.

## 1. `SchedulerConfig`

Problem: the runner's concurrency, poll interval, shutdown grace and run timeout travel together. `build_job_runner` takes 9 keyword arguments and `JobRunner.__init__` takes 11 (Data Clumps, Long Parameter List).

Plan:
- Add a frozen dataclass `SchedulerConfig` (`max_concurrent`, `poll_seconds`, `shutdown_grace_seconds`, `run_timeout_seconds`) in `june.scheduling`, validated like the current settings.
- `JobRunner` takes `config: SchedulerConfig` in place of the four loose arguments. `JobRunner.with_chat` keeps working.
- `config.py` exposes a `scheduler_config` property (like `scheduled_budget`); `composition.py` passes it through. Keep the default constants where they are now (`config.py`, single source).
- Update `tests/unit/test_scheduling_runner.py` and `tests/unit/test_scheduler_wiring.py` call sites only.

## 2. `SqliteExecutor`

Problem: `scheduling/adapters/sqlite.py` and `sqlite_runs.py` copy the connection setup, the lock, `_run`, `_run_locked` and `close` almost verbatim (Duplicated Code).

Plan:
- Extract a small `SqliteExecutor` into `adapters/sqlite_common.py` (next to `stamp` and `translate`): opens the connection, owns the lock, runs a statement, translates errors, closes.
- Both stores hold an executor instead of their own copies. Keep `sqlite3` inside `scheduling/adapters` (import-linter).
- No change to SQL, schema or the `kind` migration. The two contract suites are the safety net.

## 3. Split `composition.py`

Problem: `composition.py` (528 lines) wires sandbox, MCP lifecycle, delegation, scheduler and memory, so it changes for many unrelated reasons (Divergent Change).

Plan:
- Keep `composition.py` as the single composition root (ADR 0006) exposing `build_app`, `App` and `start_mcp_servers`/`stop_mcp_servers` with unchanged signatures.
- Move the scheduler wiring (`build_job_runner`, `scheduled_chat`) into a sibling module, for example `composition_scheduling.py`. Move one more cohesive group only if it clearly separates (MCP lifecycle is the likeliest).
- Update `.importlinter` `ignore_imports` so the layering contracts still hold, and run `make arch` first, since the new module needs the same exceptions as `composition`.
- Do not change public import paths used by tests and the CLI; re-export from `composition` where needed.

## Done when

- `make check` and `make arch` pass; `june.scheduling` coverage stays at or above 80%.
- Net behaviour is unchanged: no test is edited beyond imports and constructor call sites.
- `composition.py` is clearly smaller, and `build_job_runner` and `JobRunner.__init__` no longer take the four scheduler settings individually.
