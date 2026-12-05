# Domain, application and adapters layout in every module

Status: ready-for-agent
Source: user request, grilling session of 2026-12-05
Branch: `refactor/tooling-ddd-layout` (tooling, done); one branch per later module

## Problem Statement

Only `memory` follows the `domain` / `application` / `adapters` / `ports.py` layout. `tooling`, `safety`, `runtime` and `scheduling` mix pure rules, orchestration and vendor code at one level, so it is unclear where new code goes. In `tooling` the confusion is worst: tools sit in `adapters/` (`files.py`, `web_fetch.py`, `run_command.py`, `mcp_tool.py`) and at the top level (`delegate.py`, `remember.py`), and some call the filesystem or httpx directly instead of an adapter. The tool registry is a concrete class with no port, so a second kind (for example file based) cannot be added without editing callers. ADR 0002 ("domain layer only in memory") is now out of date.

## Solution

Lay every bounded module out like `memory`, and enforce it with import-linter.

- `ports.py` holds every protocol and interface of the module.
- `domain/` holds pure types and rules (no I/O, no logging, no vendor SDK).
- `application/` holds orchestration and business logic, including combining several ports.
- `adapters/` holds implementers of ports and is the only place external calls happen.
- Empty folders are not created.

`tooling` is done as the pilot (issues 01 and 02). The other modules follow, one pull request each, with no behaviour change.

## User Stories

1. As a developer, I want every module to have the same layout as `memory`, so that I know where a new file goes.
2. As a developer, I want every protocol of a module in its `ports.py`, so that I find the module's seams in one file.
3. As a developer, I want implementers of a port in `adapters/`, so that vendor code has one home.
4. As a developer, I want logic that combines several ports in `application/`, so that it is testable with fakes.
5. As a developer, I want pure rules in `domain/`, so that they have no I/O or vendor imports.
6. As a developer, I want every tool in `tooling/application/tools/`, so that there is no confusion between `delegate`, `remember` and adapter tools.
7. As a developer, I want a tool's `run` to validate arguments, call ports and frame the result, so that tools never touch a vendor or the filesystem directly.
8. As a developer, I want a `Fetcher` port and a `WorkspaceFiles` port, so that `web_fetch` and the file tools are tested against fakes.
9. As a developer, I want the tool registry behind a `ToolRegistry` port with an in-memory adapter, so that a file-based registry is a new adapter only.
10. As a developer, I want validation and error wrapping in a `ToolExecutor` that works on any registry, so that no registry re-implements them.
11. As a developer, I want each tool's name, description and parameter schema as constants at the top of its file, so that changing a definition is a one-line edit.
12. As a developer, I want the SSRF address policy in `tooling/domain` and the per-hop checks in the `Fetcher` adapter, so that the existing guarantee (every hop validated, connection pinned to the validated address) is unchanged.
13. As a developer, I want the safety gates and `decide` in `safety/application`, and the gate policy table and protected paths in `safety/domain`, so that logging and orchestration stay out of the pure layer.
14. As a developer, I want the runtime loop, chat, context, compaction, session closer and Sub-agent runner in `runtime/application`, so that they follow the same rule.
15. As a developer, I want the Job, Schedule, Run and scheduler config in `scheduling/domain` and the Tick and Job runner in `scheduling/application`.
16. As a developer, I want import-linter to fail when a module's `domain` imports I/O or adapters, or `application` imports adapters, so that the layout cannot rot.
17. As a developer, I want only the composition root and tests to import adapters, for every module.
18. As a maintainer, I want `docs/ARCHITECTURE.md`, the glossary and an ADR to describe the layout, so that the docs match the code.
19. As a maintainer, I want one pull request per module, each passing `make check`, so that each move is reviewable.
20. As a maintainer, I want no behaviour change in any move, so that the existing tests keep proving the same things.

## Implementation Decisions

- Modules in scope: `tooling`, `safety`, `runtime`, `scheduling`, `conversation`, `llm`. Out of scope: `observability`, `shared`, `interfaces`, `config.py` and the `composition*` files (cross-cutting or edge code).
- **Placement rule.** Pure types and rules go to `domain/`. Orchestration, and anything combining ports or logging, goes to `application/`. Implementers of ports, and anything that does external calls or wraps a vendor, go to `adapters/`. Each issue confirms its files' placement by reading them; a file that logs or does async work is not domain.
- **Tooling (done).** `domain`: `validation`, `net_policy`. `application`: `ToolExecutor`, `application/tools/` (`read_file`, `write_file`, `web_fetch`, `run_command`, MCP, `remember`, `delegate`). `adapters`: `InMemoryToolRegistry`, `LocalWorkspaceFiles`, `HttpxFetcher`, sandboxes, `mcp_stdio`. New ports: `ToolRegistry`, `WorkspaceFiles`, `Fetcher`. The file adapter keeps the `read_file:` and `write_file:` error prefixes so messages do not change.
- **Safety.** `application`: the four gates and the shared decision step, renamed `decision.py` to `decide.py` (it logs and calls ports). `domain`: `policy` (the gate policy table) and `protected_paths`. `Decision`, `Verdict`, `GateName`, `Classifier`, `Judge` and `Approver` stay in `ports.py`. Existing `adapters/` stay.
- **Runtime.** `application`: `loop`, `chat`, `context`, `compaction`, `session_closer`, `sub_agent`, `gated_tools`. `adapters`: `RegistryToolRunner`, moved from the top-level `tool_runner.py`. `domain`: the Budget and stop types, if they are pure.
- **Scheduling.** `domain`: `job`, `schedule`, `run`, `scheduler_config`. `application`: `tick`, `runner`. Existing `adapters/` stay.
- **Conversation, llm.** Only the folders that have content: `conversation/session.py` goes to `domain` or `application` depending on whether it does I/O; `llm` is likely `ports` and `adapters` only.
- **Import-linter.** Generalise contract 2 ("Inside memory", plus "Inside tooling" added in issue 01) to one "Inside <module>" contract per module; extend contract 3 ("Pure domain") to every `domain` package; extend contracts 4 and 5 source lists with every `application` and `domain` package. The final issue folds the per-module contracts into the numbering.
- Each module's `__init__.py` keeps its public re-exports so callers change only the imports of names that genuinely move. Composition imports concrete adapters directly.
- One tool per file: `application/tools/` holds `read_file.py`, `write_file.py`, `web_fetch.py`, `run_command.py`, `mcp_tool.py`, `remember.py` and `delegate.py`, and `application/helpers/arguments.py` for the shared string-argument check.
- One concept per file, everywhere in scope: shared functions go to `application/helpers/`, pure rules to `domain/`, adapter parts to their own adapter files. In `tooling` this split `delegate` (output framing to `helpers/sub_agent_output`), `mcp_tool` (naming and schema rules to `domain`, `build_mcp_tools` to `application/mcp_tools`), `httpx_fetcher` (text rules to `domain/web_content`, `is_literal_ip` to `net_policy`) and `workspace_files` (`workspace_resolver`, `atomic_write`). Later issues apply the same rule to their module.
- The coding standards are written in `docs/ARCHITECTURE.md` (Coding standards).
- Tool definitions: each tool file starts with `TOOL_NAME`, `TOOL_DESCRIPTION` and `TOOL_PARAMETERS` (`delegate` uses a description template and a goals property because its goal limit is configuration), and builds its `ToolDefinition` from them. MCP tools take their definition from the server's descriptor; their templates are constants.
- No file-based tool registry is built now (YAGNI). The port plus the in-memory adapter satisfy "the registry is abstracted".
- ADR 0021 records the decision and supersedes ADR 0002; it also amends ADR 0012 (validation moves from the registry to `ToolExecutor`). New glossary terms: Tool executor, and the updated Tool registry entry.

## Testing Decisions

- **Seam:** the existing tests, moved to the new import paths. A pure move must keep every behavioural test passing unchanged in what it asserts.
- Tools are tested against fake ports (`tests/unit/test_tooling_application_tools.py` is the prior art). Adapters keep their own tests (`test_file_tools.py` via the tools, `test_web_fetch_*`, `test_sandbox_*`, `test_mcp_stdio.py`).
- Each new port gets a contract suite under `tests/contract/` when it has more than one implementer or is meant to (`test_tool_registry_contract.py` is the prior art).
- `make arch` is the test for the layout rules; each issue extends `.importlinter` and shows the new contract kept.
- Done when `make check` passes after each pull request.

## Out of Scope

- Behaviour changes, new features, or a file-based registry.
- Restructuring `observability`, `shared`, `interfaces`, `config.py` or the composition files.
- Renaming public concepts or glossary terms beyond the new Tool executor.
- Merging or splitting ADRs other than 0002 and the note on 0012.
