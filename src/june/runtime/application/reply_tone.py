"""Tone recovery: rewrite once, regenerate once, then a fixed neutral reply (ADR 0033)."""

from collections.abc import Awaitable, Callable

from june.observability import get_logger
from june.runtime.ports import ReplyRewriter, TextGuard, ToneGuard
from june.shared import SafetyDenied

NEUTRAL_FALLBACK = "Sorry, I can't give you a good answer to that right now. Please try again."
_log = get_logger(__name__)

Regenerate = Callable[[], Awaitable[str | None]]
"""Reruns the turn in the neutral state; returns the reply or None when the turn failed."""


async def _passes(
    text: str | None, reply_guard: TextGuard | None, tone_guard: ToneGuard
) -> str | None:
    """The checked reply, or None when it is missing, denied or breaks the tone policy."""
    if text is None or not text.strip():
        return None
    try:
        checked = await reply_guard.check(text) if reply_guard is not None else text
    except SafetyDenied:
        return None
    return checked if await tone_guard.check_tone(checked) is None else None


async def _rewrite(rewriter: ReplyRewriter | None, reply: str, category: str) -> str | None:
    if rewriter is None:
        return None
    try:
        return await rewriter.rewrite(reply, category)
    except Exception as exc:  # a failed rewrite moves on to regenerate
        _log.warning("tone rewrite failed: %s", type(exc).__name__)
        return None


async def _regenerate(regenerate: Regenerate) -> str | None:
    try:
        return await regenerate()
    except Exception as exc:  # a failed regeneration moves on to the fallback
        _log.warning("tone regeneration failed: %s", type(exc).__name__)
        return None


async def recover_tone(
    reply: str,
    category: str,
    *,
    tone_guard: ToneGuard,
    reply_guard: TextGuard | None,
    rewriter: ReplyRewriter | None,
    regenerate: Regenerate,
) -> str:
    """A reply that breaks no tone rule. The turn never ends in an error because of tone."""
    candidate = await _passes(await _rewrite(rewriter, reply, category), reply_guard, tone_guard)
    if candidate is not None:
        tone_guard.record_tone_step("rewritten", category, candidate)
        return candidate
    candidate = await _passes(await _regenerate(regenerate), reply_guard, tone_guard)
    if candidate is not None:
        tone_guard.record_tone_step("regenerated", category, candidate)
        return candidate
    tone_guard.record_tone_step("fallback", category, NEUTRAL_FALLBACK)
    return NEUTRAL_FALLBACK
