"""Ports (interfaces) of the scheduling module."""

from datetime import datetime
from typing import Protocol

from june.scheduling.domain.job import Job
from june.scheduling.domain.run import JobRun


class JobStore(Protocol):
    """Port: persists Jobs; `Job.id` is the identity.

    Contract every adapter must meet:

    - `add` stores a new Job; a user's 51st Job raises `DomainError`, a duplicate id
      raises `PermanentAdapterError`.
    - `get`, `remove` and `set_enabled` are scoped to the user: another user's Job
      is treated as not found (None / False).
    - `list_for_user` returns only that user's Jobs, oldest first (ties by id).
    - `set_enabled` returns the updated Job; enabling recomputes `next_run_at` from `now`.
    - `list_due` returns enabled Jobs with `next_run_at <= now`; unreadable stored rows
      are skipped and logged.
    - `claim` advances an enabled Job from `expected_next_run_at` to `new_next_run_at`
      and sets `last_run_at = claimed_at`, atomically; it returns True only for the one
      caller that wins, and False when the Job is gone, disabled or already advanced.
    - A blank id raises `PermanentAdapterError` on every method.
    - Only `TransientAdapterError` and `PermanentAdapterError` (from `june.shared`)
      escape (plus `DomainError` for limits); error text never contains secrets.
    """

    async def add(self, job: Job) -> None: ...

    async def get(self, user_id: str, job_id: str) -> Job | None: ...

    async def list_for_user(self, user_id: str) -> list[Job]: ...

    async def remove(self, user_id: str, job_id: str) -> bool: ...

    async def set_enabled(
        self, user_id: str, job_id: str, enabled: bool, now: datetime
    ) -> Job | None: ...

    async def list_due(self, now: datetime) -> list[Job]: ...

    async def claim(
        self,
        job_id: str,
        expected_next_run_at: datetime,
        new_next_run_at: datetime,
        claimed_at: datetime,
    ) -> bool: ...


class RunStore(Protocol):
    """Port: persists Job runs; `JobRun.id` is the identity.

    Contract every adapter must meet:

    - `save` stores a new run; a duplicate id raises `PermanentAdapterError`.
    - `update` replaces the stored run with the same id; an unknown id raises
      `PermanentAdapterError`.
    - `list_recent` returns at most `limit` runs of one Job, newest first
      (by `started_at`, ties by id).
    - `mark_interrupted` sets every `running` run to `interrupted` with
      `finished_at = now` and returns how many it changed.
    - `prune` keeps the newest `RUN_RETENTION` runs of one Job, deletes the rest and
      returns the Session ids of the deleted runs that had one (the caller deletes
      those Sessions).
    - A blank id raises `PermanentAdapterError`.
    - Only `TransientAdapterError` and `PermanentAdapterError` (from `june.shared`)
      escape; error text never contains secrets.
    """

    async def save(self, run: JobRun) -> None: ...

    async def update(self, run: JobRun) -> None: ...

    async def list_recent(self, job_id: str, limit: int) -> list[JobRun]: ...

    async def mark_interrupted(self, now: datetime) -> int: ...

    async def prune(self, job_id: str) -> list[str]: ...
