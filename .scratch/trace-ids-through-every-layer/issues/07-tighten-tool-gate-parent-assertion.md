# 07: Assert the tool Gate span is parented under tool.call

Status: ready-for-agent
Blocked by: none

In `tests/e2e/test_trace_across_layers.py`, replace `g["parent_span_id"] in (None, tool_span["span_id"])` with equality to the `tool.call` span id. If the code does not satisfy it, fix the code (the Gate check must run inside the `tool.call` span).

Done when: the test asserts equality and `make check` passes.
