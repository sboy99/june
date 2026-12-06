"""An `AffectStore` that keeps nothing, until the real affect store (R1.5) exists."""

from june.memory.domain import Affect


class NoOpAffectStore:
    async def record(
        self, user_id: str, text: str, *, session_id: str, affect: Affect | None = None
    ) -> None:
        return None
