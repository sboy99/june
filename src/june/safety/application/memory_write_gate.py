"""Gate 3: checks text before it is stored as a Fact, Episode or Skill."""

import re

from june.observability.redaction import REDACTED, redact_text
from june.safety.application.decide import enforce
from june.safety.ports import Classifier, Judge

# Gate 3 pass: after a sensitive key and `:` or `=`, the whole rest of the line is the secret
# (covers multi-token values such as `Authorization: Basic <b64>`).
_SECRET_LINE = re.compile(
    r"(?i)\b(?:api[_-]?key|token|password|secret|authorization|cookie)\b[\"']?[ \t]*[=:][^\n]*"
)


def _redact_secret_lines(text: str) -> str:
    return _SECRET_LINE.sub(REDACTED, text)


class MemoryWriteGate:
    """Raises `SafetyDenied` for poisoning; `check` also denies secrets, `sanitize` redacts them."""

    def __init__(self, classifier: Classifier, judge: Judge | None = None) -> None:
        self._classifier = classifier
        self._judge = judge

    async def check(self, text: str) -> None:
        await enforce("memory_write", text, self._classifier, self._judge)

    async def sanitize(self, text: str) -> str:
        """Redact secrets, then check the redacted text; poisoning and injection still raise."""
        redacted = redact_text(_redact_secret_lines(text))
        await enforce("memory_write", redacted, self._classifier, self._judge)
        return redacted
