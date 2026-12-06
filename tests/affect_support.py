"""Shared builders for affect store tests."""

from datetime import UTC, datetime, timedelta

from june.memory.domain import (
    AffectDynamics,
    PersonalityCore,
    default_appraisal_table,
)

T0 = datetime(2026, 6, 1, tzinfo=UTC)
HALF_LIFE = timedelta(hours=6)
CORE = PersonalityCore(0.1, 0.3, 0.3, 0.5, "1.0", "a" * 64)
DYNAMICS = AffectDynamics(CORE, HALF_LIFE, rapport_cap=0.15, trust_cap=0.10)
TABLE = default_appraisal_table()


class SeqIds:
    def __init__(self) -> None:
        self.n = 0

    def new_id(self) -> str:
        self.n += 1
        return f"ev{self.n}"
