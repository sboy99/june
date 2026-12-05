# 01 Metrics port, in-memory adapter and run scope

Status: ready-for-agent
Blocked by: none
Spec: ../spec.md

Add `observability/metrics.py` (port `Metrics`, no-op default, frozen value types, context-var binding + `metrics_context`/`run_scope` context managers, run accumulator) and the in-memory adapter with `snapshot()`. Pure `compute_cost(usage, input_price, output_price)`. Glossary entries (Metrics, Run metrics) and ADR 0023. Tests: record then snapshot; run accumulator rollup across a nested task; isolation of concurrent runs; cost with and without prices; no-op default.
