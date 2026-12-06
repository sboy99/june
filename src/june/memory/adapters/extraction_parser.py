"""Turns a model answer into `ExtractedCandidate`s, treating it strictly as data.

Every field is validated; an invalid or unknown-action candidate is dropped. Text is never
executed or interpreted as instructions. Only the first `MAX_RAW_ITEMS` items are examined.
"""

import json

from june.memory.adapters.openai_prompt import strip_code_fence
from june.memory.domain import Affect, EventKind, ExtractedCandidate, ExtractionAction, MemoryType
from june.observability import get_logger
from june.shared import DomainError, PermanentAdapterError

MAX_RAW_ITEMS = 20
MAX_TEXT_CHARS = 500
MAX_KEY_CHARS = 64
MAX_ID_CHARS = 128
_log = get_logger(__name__)


def parse_candidates(text: str) -> list[ExtractedCandidate]:
    """Valid candidates from the model's JSON answer; raises on an answer that is not usable."""
    try:
        data = json.loads(strip_code_fence(text))
    except json.JSONDecodeError as exc:
        raise PermanentAdapterError("extractor returned invalid JSON") from exc
    items = data.get("candidates") if isinstance(data, dict) else None
    if not isinstance(items, list):
        raise PermanentAdapterError("extractor answer has no candidates list")
    examined = items[:MAX_RAW_ITEMS]
    candidates = [c for c in map(_to_candidate, examined) if c is not None]
    dropped = len(items) - len(candidates)
    if dropped:
        _log.warning("extractor answer: dropped %d unusable candidates of %d", dropped, len(items))
    return candidates


def _number(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    return float(value)


def _short_text(value: object, limit: int, *, lower: bool = False) -> str | None:
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > limit:
        return None
    return value.strip().lower() if lower else value.strip()


def _appraisal(raw: object) -> Affect | None:
    if not isinstance(raw, dict):
        return None
    values = [_number(raw.get(key)) for key in ("valence", "arousal", "rapport_delta")]
    if any(value is None for value in values):
        return None
    valence, arousal, rapport_delta = values
    assert valence is not None and arousal is not None and rapport_delta is not None
    return Affect(valence, arousal, rapport_delta)


def _event_kind(raw: object) -> EventKind | None:
    """The closed-list kind named by the model; None when absent or not on the list."""
    if not isinstance(raw, str):
        return None
    try:
        return EventKind(raw.strip().lower())
    except ValueError:
        return None


def _to_candidate(item: object) -> ExtractedCandidate | None:
    if not isinstance(item, dict):
        return None
    try:
        return _build(item)
    except (DomainError, ValueError):
        return None


def _build(item: dict[str, object]) -> ExtractedCandidate | None:
    action = ExtractionAction(str(item.get("action", "")).lower())
    if action is ExtractionAction.NOOP:
        return ExtractedCandidate(action)
    text = _short_text(item.get("text"), MAX_TEXT_CHARS)
    importance, confidence = _number(item.get("importance")), _number(item.get("confidence"))
    if text is None or importance is None or confidence is None:
        return None
    raw_key, raw_target = item.get("profile_key"), item.get("target_id")
    profile_key = _short_text(raw_key, MAX_KEY_CHARS, lower=True)
    target_id = _short_text(raw_target, MAX_ID_CHARS)
    if (raw_key is not None and profile_key is None) or (
        raw_target is not None and target_id is None
    ):
        return None
    raw_appraisal = item.get("appraisal")
    appraisal = _appraisal(raw_appraisal)
    if raw_appraisal is not None and appraisal is None:
        return None
    raw_kind = item.get("event_kind")
    event_kind = _event_kind(raw_kind)
    if raw_kind is not None and event_kind is None:
        return None
    return ExtractedCandidate(
        action,
        MemoryType(str(item.get("type", "")).lower()),
        text,
        importance,
        confidence,
        profile_key,
        target_id,
        appraisal,
        event_kind,
    )
