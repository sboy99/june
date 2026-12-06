"""In-memory `FeedbackRecorder` and `SkillStatsStore`, for tests and offline runs."""

from june.memory.domain import FeedbackSignal, SkillStats
from june.shared.helpers import require_adapter_text


def _ordered(signals: list[FeedbackSignal]) -> list[FeedbackSignal]:
    return sorted(signals, key=lambda s: (s.created_at, s.id))


class InMemoryFeedbackRecorder:
    def __init__(self) -> None:
        self._signals: dict[str, FeedbackSignal] = {}

    async def record(self, signal: FeedbackSignal) -> None:
        self._signals[signal.id] = signal

    async def list_for_turn(
        self, user_id: str, session_id: str, turn_id: str
    ) -> list[FeedbackSignal]:
        for value, label in (
            (user_id, "user id"),
            (session_id, "session id"),
            (turn_id, "turn id"),
        ):
            require_adapter_text(value, label)
        return _ordered(
            [
                s
                for s in self._signals.values()
                if (s.user_id, s.session_id, s.turn_id) == (user_id, session_id, turn_id)
            ]
        )

    async def list_for_session(self, user_id: str, session_id: str) -> list[FeedbackSignal]:
        require_adapter_text(user_id, "user id")
        require_adapter_text(session_id, "session id")
        return _ordered(
            [
                s
                for s in self._signals.values()
                if (s.user_id, s.session_id) == (user_id, session_id)
            ]
        )


class InMemorySkillStatsStore:
    def __init__(self) -> None:
        self._stats: dict[str, SkillStats] = {}

    async def record_outcome(self, skill_name: str, success: bool) -> None:
        require_adapter_text(skill_name, "skill name")
        current = self._stats.get(skill_name, SkillStats())
        self._stats[skill_name] = SkillStats(
            current.uses + 1, current.successes + (1 if success else 0)
        )

    async def get(self, skill_name: str) -> SkillStats:
        require_adapter_text(skill_name, "skill name")
        return self._stats.get(skill_name, SkillStats())
