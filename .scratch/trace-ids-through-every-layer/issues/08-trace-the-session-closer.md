# 08: Session closer work carries a trace_id

Status: ready-for-agent
Blocked by: none

Background work in `SessionCloser` (the `memory_write` Gate and consolidation after a turn) runs with `trace_id: null`. Bind a trace for it with `ensure_trace` (using the injected `IdGenerator`), remove the `memory_write` filter in `tests/e2e/test_trace_across_layers.py`, and assert that every line of the run, including the closer's, has a `trace_id`. Add a unit test for the closer.

Done when: no log line from the run has a null `trace_id` and `make check` passes.
