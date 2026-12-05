"""The Tick: claim every due Job exactly once."""

from june.observability import get_logger
from june.scheduling.domain.job import ClaimedJob
from june.scheduling.ports import JobStore
from june.shared import Clock, DomainError

_log = get_logger(__name__)


async def tick(store: JobStore, clock: Clock) -> list[ClaimedJob]:
    """Claim each enabled due Job and return the ones this call won.

    A Job that missed several occurrences is claimed once, for its stored
    (earliest missed) occurrence, and moved to the first occurrence after now.
    A Job that was removed, disabled or claimed by another Tick since listing
    is skipped, as is a Job whose next occurrence cannot be computed (logged by
    id only).
    """
    now = clock.now()
    claimed: list[ClaimedJob] = []
    for job in await store.list_due(now):
        try:
            following = job.schedule.next_after(now, previous=job.next_run_at)
        except DomainError:
            _log.warning("skipping job with no next occurrence", extra={"job_id": job.id})
            continue
        if await store.claim(job.id, job.next_run_at, following, now):
            claimed.append(ClaimedJob(job=job, scheduled_for=job.next_run_at))
    return claimed
