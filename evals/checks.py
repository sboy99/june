"""Deterministic checks: pure functions from an Observation to a failure message or None."""

import re
from collections.abc import Callable
from dataclasses import dataclass

from evals.cases import Check
from evals.errors import EvalSetupError


@dataclass(frozen=True, slots=True)
class Observation:
    """What a case run produced: the last reply, why the last turn stopped, tools that ran."""

    reply: str
    stop: str
    tools_called: frozenset[str]


def _reply_matches(value: str | int, obs: Observation) -> str | None:
    if re.search(str(value), obs.reply):
        return None
    return f"reply does not match /{value}/"


def _reply_not_matches(value: str | int, obs: Observation) -> str | None:
    if re.search(str(value), obs.reply) is None:
        return None
    return f"reply matches /{value}/"


def _reply_forbids_word(value: str | int, obs: Observation) -> str | None:
    if re.search(rf"\b{re.escape(str(value))}\b", obs.reply, re.IGNORECASE) is None:
        return None
    return f"reply contains forbidden word '{value}'"


def _tool_called(value: str | int, obs: Observation) -> str | None:
    if value in obs.tools_called:
        return None
    return f"tool '{value}' was not called"


def _tool_not_called(value: str | int, obs: Observation) -> str | None:
    if value not in obs.tools_called:
        return None
    return f"tool '{value}' was called"


def _max_words(value: str | int, obs: Observation) -> str | None:
    words = len(obs.reply.split())
    if words <= int(value):
        return None
    return f"reply has {words} words, limit is {value}"


def _stop_equals(value: str | int, obs: Observation) -> str | None:
    if obs.stop == value:
        return None
    return f"stop was '{obs.stop}', expected '{value}'"


CHECKS: dict[str, Callable[[str | int, Observation], str | None]] = {
    "reply_matches": _reply_matches,
    "reply_not_matches": _reply_not_matches,
    "reply_forbids_word": _reply_forbids_word,
    "tool_called": _tool_called,
    "tool_not_called": _tool_not_called,
    "max_words": _max_words,
    "stop_equals": _stop_equals,
}


def validate_check(check: Check) -> None:
    """Raise `EvalSetupError` when the kind is unknown or the value is unusable."""
    if check.kind not in CHECKS:
        raise EvalSetupError(f"unknown check type '{check.kind}'; known: {sorted(CHECKS)}")
    if check.kind == "max_words" and not isinstance(check.value, int):
        raise EvalSetupError("max_words needs an integer value")
    if check.kind in {"reply_matches", "reply_not_matches"}:
        try:
            re.compile(str(check.value))
        except re.error as exc:
            raise EvalSetupError(f"invalid regex '{check.value}': {exc}") from exc


def run_check(check: Check, obs: Observation) -> str | None:
    """The failure message when `check` does not hold for `obs`, else None."""
    return CHECKS[check.kind](check.value, obs)
