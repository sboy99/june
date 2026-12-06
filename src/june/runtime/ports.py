"""Ports (interfaces) of the runtime module."""

from collections.abc import Mapping, Sequence
from typing import Any, Protocol

from june.llm import ToolCall, ToolResult, ToolSpec


class ToolRunner(Protocol):
    """Port: runs the tools the model may call.

    Contract every implementation must meet:

    - `specs` lists the tools offered to the model.
    - `run` executes one call and returns its `ToolResult`.
    - Expected failures raise an `AgentError` subclass (`ToolError`,
      `SafetyDenied`, ...); the loop turns them into error results for the model.
    - Error text never contains secrets.
    """

    @property
    def specs(self) -> Sequence[ToolSpec]: ...

    async def run(self, call: ToolCall) -> ToolResult: ...


class ToolGuard(Protocol):
    """Port: decides whether one tool call may run; raises `SafetyDenied` if not."""

    async def check(self, name: str, arguments: Mapping[str, Any]) -> None: ...


class TextGuard(Protocol):
    """Port: checks a text and returns it, possibly redacted; raises `SafetyDenied` to block."""

    async def check(self, text: str) -> str: ...


class ToneGuard(Protocol):
    """Port: Gate 4's tone check. Never raises; a checker failure counts as "fine"."""

    async def check_tone(self, text: str) -> str | None:
        """The tone category the reply breaks, or None when it is fine."""
        ...

    def record_tone_step(self, step: str, category: str, text: str) -> None:
        """Log `rewritten`, `regenerated` or `fallback` as a Gate decision."""
        ...


class ReplyRewriter(Protocol):
    """Port: rewrites a reply that broke the tone policy, keeping its facts and its help.

    Gets only the reply and the category (the cap is the adapter's own setting).
    An error or an empty result means the rewrite failed.
    """

    async def rewrite(self, reply: str, category: str) -> str: ...
