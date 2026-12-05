"""Record one fact to the bound `Metrics` and to the current run, if any."""

from june.observability.metrics import (
    ModelCallRecord,
    ToolCallRecord,
    current_metrics,
)
from june.observability.run_scope import current_run


def record_model_call(record: ModelCallRecord) -> None:
    current_metrics().record_model_call(record)
    if (run := current_run()) is not None:
        run.record_model_call(record)


def record_tool_call(record: ToolCallRecord) -> None:
    current_metrics().record_tool_call(record)
    if (run := current_run()) is not None:
        run.record_tool_call(record)


def record_gate_decision(gate: str, decision: str) -> None:
    current_metrics().record_gate_decision(gate, decision)
    if (run := current_run()) is not None:
        run.record_gate_decision(gate, decision)
