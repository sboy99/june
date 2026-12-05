# 06: End-to-end trace across layers

Status: ready-for-agent
Blocked by: 02, 03, 04, 05

E2E test on the mock model: a CLI turn that calls a tool yields one trace_id on all lines, with model, tool and gate spans parented correctly; update docs/ARCHITECTURE.md observability line.

Done when: tests cover it and `make check` passes.
