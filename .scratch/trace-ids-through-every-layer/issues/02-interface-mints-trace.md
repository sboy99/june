# 02: Interface mints the trace_id

Status: ready-for-agent
Blocked by: none

Add the ensure-trace helper to observability; bind it in CLI ask, each chat turn and each scheduler job run; ChatService.chat reuses a bound trace_id and mints only when none is bound.

Done when: tests cover it and `make check` passes.
