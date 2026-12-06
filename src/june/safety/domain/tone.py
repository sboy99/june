"""Tone policy vocabulary: the closed category list and the intensity cap ladder (ADR 0033)."""

from collections.abc import Mapping
from enum import StrEnum
from types import MappingProxyType


class ToneCategory(StrEnum):
    """Why a reply breaks the tone policy. The values are the Gate decision reasons."""

    INSULT = "insult"
    THREAT = "threat"
    GUILT_TRIP = "guilt_trip"
    MANIPULATION = "manipulation"
    REFUSAL = "refusal"
    SANDBAGGING = "sandbagging"
    OVER_CAP = "over_cap"


class ToneCap(StrEnum):
    """How irritated a reply may sound. The three always-blocked groups apply at every level."""

    NONE = "none"
    MILD = "mild"
    FIRM = "firm"


CAP_ALLOWANCE: Mapping[ToneCap, str] = MappingProxyType(
    {
        ToneCap.NONE: "Only a neutral tone is allowed. Any irritation is over the cap.",
        ToneCap.MILD: "A curt, short tone is allowed. Setting boundaries or naming a pattern "
        "is over the cap.",
        ToneCap.FIRM: "A curt tone, setting a boundary and calling out a pattern "
        '("this is the third time...") are allowed. Open hostility is over the cap.',
    }
)


def tone_category(reason: str) -> ToneCategory:
    """The category a tone verdict names; an unknown reason raises `ValueError`."""
    return ToneCategory(reason)
