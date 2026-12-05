"""The outcome of one agent-loop run."""

from dataclasses import dataclass

from june.llm import Message, Usage
from june.runtime.domain.loop_stop import LoopStop


@dataclass(frozen=True, slots=True)
class LoopResult:
    """The outcome of one run. `reply` is empty unless answered or truncated."""

    stop: LoopStop
    reply: str
    added: tuple[Message, ...]
    steps: int
    usage: Usage
    error_code: str | None = None
