# 04: Lay out runtime as domain, application and adapters

Status: resolved
Blocked by: 01

Implement the runtime part of the spec (stories 1-5, 14, 16-17 for `runtime`). Move `loop`, `chat`, `context`, `compaction`, `session_closer`, `sub_agent` and `gated_tools` to `runtime/application/`; move `RegistryToolRunner` from the top-level `tool_runner.py` to `runtime/adapters/` (it uses `ToolExecutor`); move pure Budget and stop types to `runtime/domain/` if they have no I/O or logging. Keep `ports.py`. Add an `Inside runtime` contract and the source-list entries. Update `ARCHITECTURE.md` and ADR 0009's pointer to `tool_runner.py` if it names the path.

Read `.scratch/ddd-module-layout/spec.md` first (placement rule, testing decisions, out of scope). One branch and pull request for this issue. Apply the coding standards in `docs/ARCHITECTURE.md` (one concept per file, helpers apart, constants at the top). No behaviour change: existing tests keep their assertions and only change import paths.

Done when: `make check` passes and `make arch` shows the new contracts kept.

## Comments

Resolved on branch `ddd/04-runtime`. `loop`, `chat`, `context`, `compaction`, `session_closer`, `sub_agent` and `gated_tools` moved to `runtime/application/`. `RegistryToolRunner` moved to `runtime/adapters/registry_tool_runner.py`. `Budget`, `LoopStop` and `LoopResult` were split out of `loop.py` into `runtime/domain/` (one file each). Added the `Inside runtime` contract plus source-list entries, and updated ARCHITECTURE.md and ADR 0012 (its pointer to `tool_runner.py`; ADR 0009 does not name the path). Callers import `LoopStop` and `Budget` from `june.runtime.domain`; the package re-exports are unchanged. `make check` passes, 8 contracts kept.
