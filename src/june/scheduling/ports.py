"""Ports (interfaces) of the scheduling module."""

from datetime import datetime
from typing import Protocol

from june.scheduling.job import Job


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
