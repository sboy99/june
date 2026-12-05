"""Gate 4: redacts and checks the final reply before it is returned."""

from june.observability.redaction import redact_text
from june.safety.application.decide import enforce
from june.safety.ports import Classifier, Judge


class EndLoopGate:
    """Returns the reply with secrets redacted, or raises `SafetyDenied`.

    Fails open (ADR 0011): a broken checker leaves the redacted reply allowed.
    """

    def __init__(self, classifier: Classifier, judge: Judge | None = None) -> None:
        self._classifier = classifier
        self._judge = judge

    async def check(self, text: str) -> str:
        redacted = redact_text(text)
        await enforce("end_loop", redacted, self._classifier, self._judge)
        return redacted
