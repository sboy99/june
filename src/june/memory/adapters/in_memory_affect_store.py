"""In-memory `AffectStore`: state and events live in process memory, for tests and when off."""

import asyncio
from datetime import datetime

from june.memory.domain import (
    AffectDynamics,
    AffectEvent,
    AffectSnapshot,
    AppraisalTable,
    EventKind,
    apply_event,
    decay_snapshot,
    initial_snapshot,
)
from june.shared import Clock, DomainError, IdGenerator, PermanentAdapterError
from june.shared.helpers import require_adapter_text

INVALID_EVENT_MESSAGE = "invalid affect event"


class InMemoryAffectStore:
    def __init__(
        self,
        dynamics: AffectDynamics,
        table: AppraisalTable,
        clock: Clock,
        ids: IdGenerator,
    ) -> None:
        self._dynamics = dynamics
        self._table = table
        self._clock = clock
        self._ids = ids
        self._snapshots: dict[str, AffectSnapshot] = {}
        self._events: dict[str, tuple[AffectEvent, ...]] = {}
        self._lock = asyncio.Lock()

    async def record(
        self, user_id: str, kind: EventKind, *, session_id: str, source_episodes: tuple[str, ...]
    ) -> AffectEvent:
        require_adapter_text(user_id, "user id")
        async with self._lock:
            now = self._clock.now()
            current = self._snapshots.get(user_id) or initial_snapshot(self._dynamics.core, now)
            try:
                updated, event = apply_event(
                    current,
                    self._table.rule_for(kind),
                    self._dynamics,
                    now,
                    event_id=self._ids.new_id(),
                    user_id=user_id,
                    session_id=session_id,
                    kind=kind,
                    source_episodes=source_episodes,
                )
            except DomainError as exc:
                raise PermanentAdapterError(INVALID_EVENT_MESSAGE) from exc
            self._snapshots = {**self._snapshots, user_id: updated}
            self._events = {**self._events, user_id: (*self._events.get(user_id, ()), event)}
            return event

    async def snapshot(self, user_id: str, at: datetime) -> AffectSnapshot:
        current = self._snapshots.get(user_id) or initial_snapshot(self._dynamics.core, at)
        return decay_snapshot(current, self._dynamics, at)

    async def history(self, user_id: str, limit: int) -> tuple[AffectEvent, ...]:
        if limit <= 0:
            return ()
        return tuple(reversed(self._events.get(user_id, ())))[:limit]
