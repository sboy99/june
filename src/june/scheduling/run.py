"""The `JobRun` value: the record of one Scheduled run (never holds reply text)."""

from dataclasses import dataclass
from datetime import datetime

from june.shared import DomainError
from june.shared.helpers import require_text, require_utc

RUN_RETENTION = 50

OUTCOME_RUNNING = "running"
OUTCOME_CONSOLIDATED = "consolidated"
OUTCOME_FAILED = "failed"
OUTCOME_INTERRUPTED = "interrupted"


@dataclass(frozen=True)
class JobRun:
    """An immutable run record. `outcome` is `running`, a Loop stop value, `consolidated`,
    `failed` or `interrupted`; `prompt` runs carry a Session id, `consolidate` runs counts."""

    id: str
    job_id: str
    occurrence: datetime
    started_at: datetime
    outcome: str = OUTCOME_RUNNING
    finished_at: datetime | None = None
    error_code: str | None = None
    session_id: str | None = None
    episodes_consolidated: int | None = None
    facts_stored: int | None = None
    facts_skipped: int | None = None

    def __post_init__(self) -> None:
        require_text(self.id, "run id")
        require_text(self.job_id, "job id")
        require_text(self.outcome, "run outcome")
        require_utc(self.occurrence, "occurrence time")
        require_utc(self.started_at, "started time")
        if self.finished_at is not None:
            require_utc(self.finished_at, "finished time")
        for count in (self.episodes_consolidated, self.facts_stored, self.facts_skipped):
            if count is not None and count < 0:
                raise DomainError("consolidation counts must not be negative")
