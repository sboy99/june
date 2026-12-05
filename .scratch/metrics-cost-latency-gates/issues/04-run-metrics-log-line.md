# 04 run_metrics log line at run end

Status: ready-for-agent
Blocked by: 02, 03
Spec: ../spec.md

Bind a run scope in the Chat service turn and the scheduled Job run, bind the in-memory Metrics in composition, and emit one `run_metrics` INFO line on exit (also on error/cancel). Update `docs/ARCHITECTURE.md`. Tests: end-to-end on mock LLM (extend the e2e chat test) asserting the line's fields, no raw content, Sub-agent rollup, scheduled run emits line. Final `make check`.
