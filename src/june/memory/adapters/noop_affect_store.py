"""An `AffectStore` that keeps nothing, until the real affect store (R1.5) exists."""


class NoOpAffectStore:
    async def record(self, user_id: str, text: str, *, session_id: str) -> None:
        return None
