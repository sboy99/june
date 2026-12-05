"""Limits for one agent-loop turn."""

from dataclasses import dataclass

from june.shared import DomainError

DEFAULT_MAX_STEPS = 10
DEFAULT_MAX_REPEATED_CALLS = 3
MIN_REPEATED_CALLS = 2


@dataclass(frozen=True, slots=True)
class Budget:
    """Limits for one turn: model calls, total tokens, elapsed time, repeated identical calls."""

    max_steps: int = DEFAULT_MAX_STEPS
    max_total_tokens: int | None = None
    max_seconds: float | None = None
    max_repeated_calls: int = DEFAULT_MAX_REPEATED_CALLS

    def __post_init__(self) -> None:
        if self.max_steps < 1:
            raise DomainError("max_steps must be at least 1")
        if self.max_total_tokens is not None and self.max_total_tokens < 1:
            raise DomainError("max_total_tokens must be at least 1")
        if self.max_seconds is not None and self.max_seconds <= 0:
            raise DomainError("max_seconds must be positive")
        if self.max_repeated_calls < MIN_REPEATED_CALLS:
            raise DomainError(f"max_repeated_calls must be at least {MIN_REPEATED_CALLS}")
