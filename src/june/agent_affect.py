"""Builds the affect store and its personality core for `build_agent` (ADR 0025, ADR 0031)."""

import hashlib
import re

from june.config import Settings
from june.memory import AffectDynamics, AffectStore, PersonalityCore
from june.memory.adapters.in_memory_affect_store import InMemoryAffectStore
from june.memory.adapters.sqlite_affect_store import SqliteAffectStore
from june.shared import Clock, IdGenerator

AFFECT_DB_FILE = "affect.db"
UNVERSIONED_PERSONA = "unversioned"
_VERSION_LINE = re.compile(r"^Version:[ \t]*(\S+)[ \t]*$", re.MULTILINE)


def build_personality_core(settings: Settings, soul: str) -> PersonalityCore:
    """Fixed traits from settings plus the persona's `Version:` line and sha256."""
    match = _VERSION_LINE.search(soul)
    return PersonalityCore(
        baseline_valence=settings.affect_baseline_valence,
        baseline_arousal=settings.affect_baseline_arousal,
        initial_rapport=settings.affect_initial_rapport,
        initial_trust=settings.affect_initial_trust,
        persona_version=match.group(1) if match else UNVERSIONED_PERSONA,
        persona_sha=hashlib.sha256(soul.encode("utf-8")).hexdigest(),
    )


def build_affect_store(
    settings: Settings, soul: str, clock: Clock, ids: IdGenerator
) -> AffectStore:
    """The SQLite store in the data directory, or an in-memory one when affect is disabled."""
    dynamics = AffectDynamics(
        build_personality_core(settings, soul),
        settings.affect_mood_half_life,
        settings.affect_rapport_cap,
        settings.affect_trust_cap,
    )
    table = settings.affect_appraisal_table
    if not settings.affect_enabled:
        return InMemoryAffectStore(dynamics, table, clock, ids)
    return SqliteAffectStore(settings.data_dir / AFFECT_DB_FILE, dynamics, table, clock, ids)
