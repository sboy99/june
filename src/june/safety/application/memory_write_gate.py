"""Gate 3: checks text before it is stored as a Fact, Episode or Skill."""

from june.observability.redaction import redact_text
from june.safety.application.decide import enforce
from june.safety.ports import Classifier, Judge


class MemoryWriteGate:
    """Raises `SafetyDenied` for poisoning; `check` also denies secrets, `sanitize` redacts them."""

    def __init__(self, classifier: Classifier, judge: Judge | None = None) -> None:
        self._classifier = classifier
        self._judge = judge

    async def check(self, text: str) -> None:
        await enforce("memory_write", text, self._classifier, self._judge)

    async def sanitize(self, text: str) -> str:
        """Redact secrets, then check the redacted text; poisoning and injection still raise."""
        redacted = redact_text(text)
        await enforce("memory_write", redacted, self._classifier, self._judge)
        return redacted
