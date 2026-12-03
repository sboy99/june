# Scheduler wiring, settings, june scheduler, docs

Status: resolved
Blocked by: 03, 04

Spec: ../spec.md (stories 12, 15; decisions: Scheduled Budget, CLI, `App` exposes; Testing: CLI scheduler, Composition test; Docs). ADR 0018.

Add settings JUNE_SCHEDULER_MAX_CONCURRENT (3), JUNE_SCHEDULER_POLL_SECONDS (30), JUNE_SCHEDULER_SHUTDOWN_GRACE_SECONDS (30) and scheduled-run Budget settings (10 steps, 50000 tokens, 120 s). In `composition.py` build the scheduled chat port via `chat_service.with_agent_loop(...)` with that Budget and expose `run_store` and `job_runner` on `App`. Add `june scheduler` (boot, start MCP servers, run loop, stop servers). Update the `scheduling` line in docs/ARCHITECTURE.md and the Job glossary entry with `kind`.

Done when: composition test and scheduler start/stop CLI test pass; `make check` passes.

## Answer

Implemented on integration/ship-346.
