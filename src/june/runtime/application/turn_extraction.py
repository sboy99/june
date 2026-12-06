"""Background memory extraction after an answered Turn, off the reply path.

`schedule` creates a task and returns at once. Tasks of one user run one after another, so
two Turns never extract concurrently for the same user. A failure is logged and never
reaches the caller. Only the user message and the reply are passed on, never tool results.
"""

import asyncio
from typing import Protocol

from june.memory import ExtractionResult
from june.observability import ensure_trace, get_logger
from june.shared import AgentError, IdGenerator

_log = get_logger(__name__)


class TurnExtracting(Protocol):
    """Matches `MemoryExtractor`: decide what to remember from one exchange."""

    async def execute(
        self, user_id: str, session_id: str, user_message: str, reply: str
    ) -> ExtractionResult: ...


class TurnExtraction:
    """Runs a `TurnExtracting` in the background, one task per user at a time."""

    def __init__(self, extractor: TurnExtracting, ids: IdGenerator | None = None) -> None:
        self._extractor = extractor
        self._ids = ids
        self._locks: dict[str, asyncio.Lock] = {}
        self._tasks: set[asyncio.Task[None]] = set()

    def schedule(self, user_id: str, session_id: str, user_message: str, reply: str) -> None:
        """Start the extraction for one answered Turn and return immediately."""
        task = asyncio.get_running_loop().create_task(
            self._run(user_id, session_id, user_message, reply)
        )
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def drain(self) -> None:
        """Wait for all scheduled extractions to finish."""
        while self._tasks:
            await asyncio.gather(*self._tasks)

    async def _run(self, user_id: str, session_id: str, user_message: str, reply: str) -> None:
        lock = self._locks.setdefault(user_id, asyncio.Lock())
        with ensure_trace(self._ids):
            async with lock:
                try:
                    await self._extractor.execute(user_id, session_id, user_message, reply)
                except AgentError as exc:
                    _log.warning("turn extraction failed: %s", exc.code)
                except Exception:
                    _log.exception("turn extraction raised an unexpected exception")
