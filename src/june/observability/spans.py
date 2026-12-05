"""Spans: a timed, named step of a request that logs one line when it finishes.

The current span id lives in a context variable, so nested spans find their
parent automatically and concurrent requests stay separate.
"""

import time
from collections.abc import Generator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field

from june.observability.context import new_trace_id
from june.observability.logging import get_logger

SPAN_MESSAGE = "span"
STATUS_OK = "ok"
STATUS_ERROR = "error"
_MS_PER_SECOND = 1000

_log = get_logger(__name__)
_current_span_id: ContextVar[str | None] = ContextVar("june_span_id", default=None)


@dataclass(slots=True)
class SpanHandle:
    """Lets the body of a span add attributes known only after it ran."""

    id: str
    attributes: dict[str, object] = field(default_factory=dict)

    def set(self, **attributes: object) -> None:
        """Add attributes to the line logged when the span finishes."""
        self.attributes.update(attributes)


@contextmanager
def span(name: str, **attributes: object) -> Generator[SpanHandle, None, None]:
    """Time the block and log one INFO `span` line when it ends, even on error.

    On an exception the line has `status: error` and `error_type` (the class name
    only, never the message); the exception is re-raised.
    """
    handle = SpanHandle(new_trace_id(), dict(attributes))
    parent = _current_span_id.get()
    token = _current_span_id.set(handle.id)
    started = time.monotonic()
    status: dict[str, object] = {"status": STATUS_OK}
    try:
        yield handle
    except BaseException as exc:
        status = {"status": STATUS_ERROR, "error_type": type(exc).__name__}
        raise
    finally:
        _current_span_id.reset(token)
        _log.info(
            SPAN_MESSAGE,
            extra={
                **handle.attributes,
                **status,
                "span_name": name,
                "span_id": handle.id,
                "parent_span_id": parent,
                "duration_ms": round((time.monotonic() - started) * _MS_PER_SECOND, 3),
            },
        )
