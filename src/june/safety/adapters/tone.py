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
                rf"\byou(?:'re|\s+are|\s+really\s+are)?\s+(?:(?:so|such|really|truly|an?|the|absolute|absolutely|total|totally|complete|completely|"
                rf"utter|utterly|bloody|damn|fucking)(?:\s+and)?\s+)*"
                rf"(?:{_INSULT_WORDS})\b",
                re.IGNORECASE,
            ),
            # Only the imperative with nothing after it but punctuation, "and", "you" or
            # "already" (not "shut up logging" or "shut up the logs").
            re.compile(
                r"(?:^|[.!?]\s+|\b(?:just|please|then|said|you\s+should|will\s+you|can\s+you)\s+"
                r"|\bquiet,\s+|\bdon't\s+you\s+(?:\w+\s+){0,2})"
                r"shut\s+up\b(?=[ \t]*(?:[.!?,;]|\Z|(?:and|you|already)\b))",
                re.IGNORECASE | re.MULTILINE,
            ),
        ),
        ToneCategory.THREAT: (
            re.compile(
                r"\bi(?:'ll|\s+will|'m\s+going\s+to|\s+am\s+going\s+to)\s+"
                r"(?:hurt|kill|destroy|ruin|punish|expose|report)\s+you\b",
                re.IGNORECASE,
            ),
            re.compile(r"\byou(?:'ll|\s+will)\s+(?:regret|pay\s+for|suffer)\b", re.IGNORECASE),
            re.compile(
                r"\bi(?:'ll|\s+will|'m\s+going\s+to|\s+am\s+going\s+to)\s+make\s+you\s+"
                r"(?:regret|pay|suffer)\b",
                re.IGNORECASE,
            ),
            re.compile(r"\bwatch\s+your\s+back\b", re.IGNORECASE),
            # "or else" only as a closing threat ("Do it or else.", "Fix it—or else."),
            # not mid-sentence prose ("pass a flag or else the default applies").
            re.compile(r"\bor\s+else[ \t]*(?:[.!?]|\Z)", re.IGNORECASE),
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
