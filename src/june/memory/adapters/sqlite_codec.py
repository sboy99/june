"""Serialise Facts and Episodes to the `item_json` column and back."""

import json
from datetime import datetime
from typing import Any

from june.memory.domain import Affect, Episode, EpisodeStatus, Fact, MemoryType


def _affect_to_dict(affect: Affect | None) -> dict[str, float] | None:
    if affect is None:
        return None
    return {
        "valence": affect.valence,
        "arousal": affect.arousal,
        "rapport_delta": affect.rapport_delta,
    }


def _affect_from_dict(data: dict[str, float] | None) -> Affect | None:
    if data is None:
        return None
    return Affect(data["valence"], data["arousal"], data["rapport_delta"])


def item_to_json(item: Fact | Episode) -> str:
    base: dict[str, Any] = {
        "id": item.id,
        "user_id": item.user_id,
        "session_id": item.session_id,
        "created_at": item.created_at.isoformat(),
        "last_accessed": item.last_accessed.isoformat(),
        "type": item.type.value,
        "importance": item.importance,
        "confidence": item.confidence,
        "affect": _affect_to_dict(item.affect),
        "supersedes": item.supersedes,
        "source_episode": item.source_episode,
    }
    if isinstance(item, Fact):
        base.update(
            text=item.text,
            source=item.source,
            profile_key=item.profile_key,
            superseded_by=item.superseded_by,
        )
    else:
        base.update(summary=item.summary, status=item.status.value)
    return json.dumps(base, ensure_ascii=False)


def item_from_json(kind: str, raw: str) -> Fact | Episode:
    data = json.loads(raw)
    common: dict[str, Any] = {
        "id": data["id"],
        "user_id": data["user_id"],
        "session_id": data["session_id"],
        "created_at": datetime.fromisoformat(data["created_at"]),
        "last_accessed": datetime.fromisoformat(data["last_accessed"]),
        "type": MemoryType(data["type"]),
        "importance": data["importance"],
        "confidence": data["confidence"],
        "affect": _affect_from_dict(data["affect"]),
        "supersedes": data["supersedes"],
        "source_episode": data["source_episode"],
    }
    if kind == "fact":
        return Fact(
            text=data["text"],
            source=data["source"],
            profile_key=data["profile_key"],
            superseded_by=data["superseded_by"],
            **common,
        )
    return Episode(summary=data["summary"], status=EpisodeStatus(data["status"]), **common)
