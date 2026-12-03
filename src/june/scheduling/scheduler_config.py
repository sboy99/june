"""The `SchedulerConfig`: the settings the `JobRunner` runs under."""

from dataclasses import dataclass


@dataclass(frozen=True)
class SchedulerConfig:
    """How many runs go at once, how often to tick, and how long runs and shutdown may take."""

    max_concurrent: int
    poll_seconds: float
    shutdown_grace_seconds: float
    run_timeout_seconds: float

    def __post_init__(self) -> None:
        if self.max_concurrent < 1:
            raise ValueError("max_concurrent must be at least 1")
        if self.poll_seconds <= 0:
            raise ValueError("poll_seconds must be greater than 0")
        if self.shutdown_grace_seconds < 0:
            raise ValueError("shutdown_grace_seconds must not be negative")
        if self.run_timeout_seconds <= 0:
            raise ValueError("run_timeout_seconds must be greater than 0")
