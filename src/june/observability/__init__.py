"""Observability: structured JSON logging, request context, secret redaction and metrics."""

from june.observability.activity import (
    NOOP_ACTIVITY,
    ActivityEvent,
    ActivityReporter,
    ModelThinking,
    NoopActivity,
    ToolFinished,
    ToolStarted,
    activity_context,
    current_activity,
    tool_preview,
)
from june.observability.content import content_digest, content_fields
from june.observability.context import (
    RequestContext,
    current_context,
    ensure_trace,
    new_trace_id,
    request_context,
)
from june.observability.cost import Prices, compute_cost
from june.observability.logging import configure_logging, get_logger
from june.observability.metrics import (
    NOOP_METRICS,
    LatencySummary,
    Metrics,
    MetricsSnapshot,
    ModelCallRecord,
    ModelPurpose,
    NoopMetrics,
    TokenTotals,
    ToolCallRecord,
    ToolOutcome,
    current_metrics,
    metrics_context,
)
from june.observability.recording import (
    record_gate_decision,
    record_model_call,
    record_tool_call,
)
from june.observability.redaction import REDACTED
from june.observability.run_scope import RunSummary, run_scope
from june.observability.spans import SpanHandle, span

__all__ = [
    "NOOP_ACTIVITY",
    "ActivityEvent",
    "ActivityReporter",
    "ModelThinking",
    "NoopActivity",
    "ToolFinished",
    "ToolStarted",
    "activity_context",
    "current_activity",
    "tool_preview",
    "NOOP_METRICS",
    "REDACTED",
    "ModelPurpose",
    "LatencySummary",
    "Metrics",
    "MetricsSnapshot",
    "ModelCallRecord",
    "NoopMetrics",
    "Prices",
    "RequestContext",
    "RunSummary",
    "TokenTotals",
    "ToolCallRecord",
    "ToolOutcome",
    "compute_cost",
    "configure_logging",
    "content_digest",
    "content_fields",
    "current_context",
    "current_metrics",
    "ensure_trace",
    "SpanHandle",
    "get_logger",
    "metrics_context",
    "new_trace_id",
    "record_gate_decision",
    "record_model_call",
    "record_tool_call",
    "request_context",
    "run_scope",
    "span",
]
