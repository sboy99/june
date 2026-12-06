"""Gate 3: checks text before it is stored as a Fact, Episode or Skill."""

import re

from june.observability.redaction import REDACTED, SENSITIVE_WORD_REGEX, redact_text
from june.safety.application.decide import enforce
from june.safety.ports import Classifier, Judge

# Gate 3 pass: after a sensitive key (also inside compound names such as `client_secret`) and `:`
# or `=`, the whole value is the secret: the rest of the line (covers `Authorization: Basic <b64>`),
# the next non-empty line when the value is empty, or a quoted value up to its closing quote.
_SECRET_KEYS = rf"{SENSITIVE_WORD_REGEX}|passwd|pwd|private[_-]?key"
_SECRET_LINE = re.compile(
    rf"""(?ix)
    (?:{_SECRET_KEYS})(?:[_-]\w+)*["']?[ \t]*[=:]
    (?:
        [ \t]*(?P<quote>["'])[\s\S]*?(?P=quote)[^\n]*
        |
        [ \t]*(?:\n\s*)?[^\n]*
    )
    """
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
