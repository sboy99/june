"""Gate 4 tone check: rules first, then the model judge on every reply (ADR 0033)."""

from june.observability import get_logger, record_gate_decision
from june.safety.application.decide import log_decision
from june.safety.domain.tone import ToneCategory, tone_category
from june.safety.ports import Classifier, Decision, GateName, Judge, Verdict

TONE_QUESTION = "Check the tone of this reply."
_GATE: GateName = "end_loop"
_log = get_logger(__name__)


async def check_tone(
    text: str, classifier: Classifier, judge: Judge | None = None
) -> ToneCategory | None:
    """The category the reply breaks, or None when it is fine.

    The Judge is asked on every reply the rules allow. A checker failure fails open
    (ADR 0011): the reply is treated as fine and a warning is logged.
    """
    try:
        verdict = classifier.classify(text)
        if verdict.decision == "allow" and judge is not None:
            verdict = await judge.judge(text, TONE_QUESTION)
        category = tone_category(verdict.reason) if verdict.decision == "deny" else None
    except Exception:
        _log.warning("end_loop tone checker failed", exc_info=True)
        return None
    if category is not None:
        record_tone_step("blocked", category, text)
    return category


def record_tone_step(step: str, category: ToneCategory, text: str) -> None:
    """Log one step of the tone flow as an end_loop Gate decision; no reply text is logged."""
    decision: Decision = "deny" if step == "blocked" else "allow"
    record_gate_decision(_GATE, decision)
    log_decision(_GATE, text, Verdict(decision, "medium", f"tone {step}: {category.value}"))
