"""The `Job` value: a prompt to run on a Schedule, owned by one user."""

from dataclasses import dataclass, replace
from datetime import datetime

from june.scheduling.schedule import Schedule
from june.shared import Clock, DomainError, IdGenerator
from june.shared.helpers import require_text, require_utc

MAX_NAME_LENGTH = 100
MAX_PROMPT_LENGTH = 4000
MAX_JOBS_PER_USER = 50


@dataclass(frozen=True)
class Job:
    """An immutable scheduled prompt; `next_run_at` is its next due occurrence."""

    id: str
    user_id: str
    name: str
    prompt: str
    schedule: Schedule
    next_run_at: datetime
    created_at: datetime
    enabled: bool = True
    last_run_at: datetime | None = None

    def __post_init__(self) -> None:
        require_text(self.id, "job id")
        require_text(self.user_id, "user id")
        require_text(self.name, "job name")
        require_text(self.prompt, "job prompt")
        if len(self.name) > MAX_NAME_LENGTH:
            raise DomainError(f"job name must be at most {MAX_NAME_LENGTH} characters")
        if len(self.prompt) > MAX_PROMPT_LENGTH:
            raise DomainError(f"job prompt must be at most {MAX_PROMPT_LENGTH} characters")
        require_utc(self.next_run_at, "next run time")
        require_utc(self.created_at, "created time")
        if self.last_run_at is not None:
            require_utc(self.last_run_at, "last run time")

    @classmethod
    def create(
        cls,
        *,
        user_id: str,
        name: str,
        prompt: str,
        schedule: str,
        clock: Clock,
        ids: IdGenerator,
    ) -> "Job":
        """A new enabled Job whose first run is the first occurrence after now."""
        parsed = Schedule.parse(schedule)
        now = clock.now()
        return cls(
            id=ids.new_id(),
            user_id=user_id,
            name=name,
            prompt=prompt,
            schedule=parsed,
            next_run_at=parsed.next_after(now),
            created_at=now,
        )

    def with_enabled(self, enabled: bool, now: datetime) -> "Job":
        """Enabled or disabled copy; no-op if unchanged, else enabling recomputes from `now`."""
        if enabled == self.enabled:
            return self
        if not enabled:
            return replace(self, enabled=False)
        return replace(self, enabled=True, next_run_at=self.schedule.next_after(now))


@dataclass(frozen=True)
class ClaimedJob:
    """A Job a Tick claimed, with the occurrence it was claimed for."""

    job: Job
    scheduled_for: datetime
