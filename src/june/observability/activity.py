"""Activity reporter port: live facts about what the agent is doing, for a human watching.

Events carry tool names, a redacted short argument preview, outcomes and durations; never
tool output. The active reporter is held in a context variable (default: a no-op), like
`Metrics` (ADR 0023), so Sub-agent calls inherit it and no constructor changes.
"""

from collections.abc import Generator, Mapping
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from typing import Final, Protocol

from june.observability.metrics import ToolOutcome
from june.observability.redaction import redact_value

PREVIEW_MAX_ARGUMENTS: Final = 3
PREVIEW_MAX_CHARS: Final = 60
ELLIPSIS: Final = "…"


@dataclass(frozen=True)
class ModelThinking:
    """The model call started (`active`) or ended (not `active`)."""

    active: bool


@dataclass(frozen=True)
class ToolStarted:
    """A tool call began; `preview` is the redacted, shortened argument summary."""

    tool: str
    preview: str


@dataclass(frozen=True)
class ToolFinished:
    """A tool call ended; `error_code` is set when it failed with a known code."""

    tool: str
    outcome: ToolOutcome
    seconds: float
    error_code: str | None = None


ActivityEvent = ModelThinking | ToolStarted | ToolFinished


class ActivityReporter(Protocol):
    """Port: a sink for activity events."""

    def report(self, event: ActivityEvent) -> None: ...


class NoopActivity:
    """Reports nothing; the default when no reporter is bound."""

    def report(self, event: ActivityEvent) -> None:
        return None


NOOP_ACTIVITY = NoopActivity()
_activity: ContextVar[ActivityReporter] = ContextVar("june_activity", default=NOOP_ACTIVITY)


def current_activity() -> ActivityReporter:
    """The reporter bound right now (a no-op outside `activity_context`)."""
    return _activity.get()


@contextmanager
def activity_context(reporter: ActivityReporter) -> Generator[None, None, None]:
    """Bind `reporter` for the block, in this task and the tasks it creates."""
    token = _activity.set(reporter)
    try:
        yield
    finally:
        _activity.reset(token)


def tool_preview(arguments: Mapping[str, object]) -> str:
    """First few `key=value` pairs on one line, redacted, cut at `PREVIEW_MAX_CHARS`."""
    redacted = redact_value(dict(arguments))
    pairs = redacted.items() if isinstance(redacted, dict) else ()
    shown = [f"{key}={' '.join(str(value).split())}" for key, value in pairs]
    text = " ".join(shown[:PREVIEW_MAX_ARGUMENTS])
    if len(text) <= PREVIEW_MAX_CHARS:
        return text
    return text[: PREVIEW_MAX_CHARS - len(ELLIPSIS)] + ELLIPSIS
