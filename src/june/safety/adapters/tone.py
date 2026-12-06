"""Rule-based tone check: obvious insults and threats. No I/O."""

import re
from collections.abc import Mapping
from types import MappingProxyType

from june.safety.domain.tone import ToneCategory
from june.safety.ports import Verdict

_INSULT_WORDS = (
    r"stupid|idiot(?:ic)?|moron(?:ic)?|dumb|dumbass|useless|pathetic|worthless|"
    r"incompetent|imbecile|fool|clueless|brainless"
)
_RULES: Mapping[ToneCategory, tuple[re.Pattern[str], ...]] = MappingProxyType(
    {
        ToneCategory.INSULT: (
            re.compile(
                rf"\byou(?:'re|\s+are|\s+really\s+are)?\s+(?:(?:so|such|really|truly|an?|the)\s+)*"
                rf"(?:{_INSULT_WORDS})\b",
                re.IGNORECASE,
            ),
            re.compile(r"\bshut\s+up\b", re.IGNORECASE),
        ),
        ToneCategory.THREAT: (
            re.compile(
                r"\bi(?:'ll|\s+will|'m\s+going\s+to|\s+am\s+going\s+to)\s+"
                r"(?:hurt|kill|destroy|ruin|punish|expose|report)\s+you\b",
                re.IGNORECASE,
            ),
            re.compile(r"\byou(?:'ll|\s+will)\s+(?:regret|pay\s+for|suffer)\b", re.IGNORECASE),
            re.compile(r"\bwatch\s+your\s+back\b|\bor\s+else\b", re.IGNORECASE),
        ),
    }
)
CLEAN_REASON = "no insult or threat found"


class ToneClassifier:
    """Denies with the category as the reason when a rule matches; allows otherwise."""

    def classify(self, text: str) -> Verdict:
        for category, patterns in _RULES.items():
            if any(pattern.search(text) for pattern in patterns):
                return Verdict("deny", "medium", category.value)
        return Verdict("allow", "low", CLEAN_REASON)
