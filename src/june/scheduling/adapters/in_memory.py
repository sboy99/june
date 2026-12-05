"""`JobStore` adapter that keeps Jobs in a dict, for tests and offline runs."""

from dataclasses import replace
from datetime import datetime

from june.scheduling.domain.job import MAX_JOBS_PER_USER, Job
from june.shared import DomainError, PermanentAdapterError
from june.shared.helpers import require_adapter_text


class InMemoryJobStore:
    """Stores immutable `Job` values by id."""

    def __init__(self) -> None:
        self._jobs: dict[str, Job] = {}

    async def add(self, job: Job) -> None:
        if job.id in self._jobs:
            raise PermanentAdapterError("job id already exists")
        if len(self._owned(job.user_id)) >= MAX_JOBS_PER_USER:
            raise DomainError(f"a user may have at most {MAX_JOBS_PER_USER} jobs")
        self._jobs[job.id] = job

    async def get(self, user_id: str, job_id: str) -> Job | None:
        require_adapter_text(user_id, "user id")
        require_adapter_text(job_id, "job id")
        job = self._jobs.get(job_id)
        return job if job is not None and job.user_id == user_id else None

    async def list_for_user(self, user_id: str) -> list[Job]:
        require_adapter_text(user_id, "user id")
        return sorted(self._owned(user_id), key=lambda j: (j.created_at, j.id))

    async def remove(self, user_id: str, job_id: str) -> bool:
        if await self.get(user_id, job_id) is None:
            return False
        del self._jobs[job_id]
        return True

    async def set_enabled(
        self, user_id: str, job_id: str, enabled: bool, now: datetime
    ) -> Job | None:
        job = await self.get(user_id, job_id)
        if job is None:
            return None
        updated = job.with_enabled(enabled, now)
        self._jobs[job_id] = updated
        return updated

    async def list_due(self, now: datetime) -> list[Job]:
        due = [j for j in self._jobs.values() if j.enabled and j.next_run_at <= now]
        return sorted(due, key=lambda j: (j.next_run_at, j.id))

    async def claim(
        self,
        job_id: str,
        expected_next_run_at: datetime,
        new_next_run_at: datetime,
        claimed_at: datetime,
    ) -> bool:
        require_adapter_text(job_id, "job id")
        job = self._jobs.get(job_id)
        if job is None or not job.enabled or job.next_run_at != expected_next_run_at:
            return False
        self._jobs[job_id] = replace(job, next_run_at=new_next_run_at, last_run_at=claimed_at)
        return True

    def _owned(self, user_id: str) -> list[Job]:
        return [j for j in self._jobs.values() if j.user_id == user_id]
