# 02: Keep each tool's name, description and parameters as top-level constants

Status: resolved
Blocked by: 01

Implement story 11 of `.scratch/ddd-module-layout/spec.md` for every tool in `tooling/application/tools/`.

Done when: each tool file declares its name, description and parameter schema as constants at the top and builds its `ToolDefinition` from them; `make check` passes.

## Comments

Done on the same branch. `remember`, `run_command`, `web_fetch`, `read_file` and `write_file` use `TOOL_NAME` / `TOOL_DESCRIPTION` / `TOOL_PARAMETERS`, one tool per file (`read_file.py` and `write_file.py` replaced `file_tools.py`; `application/helpers/arguments.py` holds the shared string-argument check). `delegate` uses `TOOL_DESCRIPTION_TEMPLATE` and `GOALS_PROPERTY` because the goal limit comes from configuration. `mcp_tool.py` takes its definition from the server, so only its description and header templates became constants. No test changes needed.
