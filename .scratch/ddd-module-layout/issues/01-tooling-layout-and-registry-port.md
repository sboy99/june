# 01: Lay out tooling as domain, application and adapters; make the registry a port

Status: resolved
Blocked by: none

Implement the tooling part of `.scratch/ddd-module-layout/spec.md` (stories 1-12, 16-17 for `tooling`).

Done when: `make check` passes, tools live in `tooling/application/tools/`, the filesystem and httpx code is in adapters behind `WorkspaceFiles` and `Fetcher`, and `ToolRegistry` is a port with `InMemoryToolRegistry`.

## Comments

Done on branch `refactor/tooling-ddd-layout`, commit 14c4e30. New ports `ToolRegistry`, `WorkspaceFiles`, `Fetcher`; `ToolExecutor` in `application/`; "Inside tooling" import contract added; contracts 3, 4 and 5 extended; `ARCHITECTURE.md` and the glossary updated; contract test for `ToolRegistry` and fake-port tests for the file and web tools added. `make check`: 1569 passed, 10 skipped.

Follow-up on the same branch: one tool per file (`read_file`, `write_file`), `application/helpers/` for shared functions, and the one-concept-per-file split of `delegate`, `mcp_tool`, `httpx_fetcher` and `workspace_files`. Coding standards added to `docs/ARCHITECTURE.md`.
