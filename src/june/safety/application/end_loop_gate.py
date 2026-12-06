"""Gate 4: redacts and checks the final reply, and checks its tone (ADR 0033)."""

from june.observability.redaction import redact_text
from june.safety.application.decide import enforce
from june.safety.application.tone_check import check_tone, record_tone_step
from june.safety.domain.tone import ToneCategory
from june.safety.ports import Classifier, Judge


class EndLoopGate:
    """Returns the reply with secrets redacted, or raises `SafetyDenied`.

    Fails open (ADR 0011): a broken checker leaves the redacted reply allowed.
    Tone is a separate result: `check_tone` names the category a reply breaks and the
    chat flow rewrites, regenerates or replaces it; it never raises.
    """

    def __init__(
        self,
        classifier: Classifier,
        judge: Judge | None = None,
        *,
        tone_classifier: Classifier | None = None,
        tone_judge: Judge | None = None,
    ) -> None:
        self._classifier = classifier
        self._judge = judge
        self._tone_classifier = tone_classifier
        self._tone_judge = tone_judge

    async def check(self, text: str) -> str:
        redacted = redact_text(text)
        await enforce("end_loop", redacted, self._classifier, self._judge)
        return redacted

    async def check_tone(self, text: str) -> str | None:
        """The tone category (a `ToneCategory` value) the reply breaks, or None."""
        if self._tone_classifier is None:
            return None
        category = await check_tone(text, self._tone_classifier, self._tone_judge)
        return category.value if category is not None else None

    def record_tone_step(self, step: str, category: str, text: str) -> None:
        """Log `rewritten`, `regenerated` or `fallback` as an end_loop Gate decision."""
        record_tone_step(step, ToneCategory(category), text)
