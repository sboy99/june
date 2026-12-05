# 04: Span per tool call

Status: ready-for-agent
Blocked by: 01

Wrap each tool execution in a `tool.call` span with tool name and argument/result digests only.

Done when: tests cover it and `make check` passes.
