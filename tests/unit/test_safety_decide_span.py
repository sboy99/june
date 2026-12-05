import pytest

from june.safety.application.decide import decide
from june.safety.ports import Verdict

pytestmark = pytest.mark.unit

SUBJECT = "rm -rf the-secret-subject"


class FixedClassifier:
    def __init__(self, verdict: Verdict | Exception) -> None:
        self.verdict = verdict

    def classify(self, subject: str) -> Verdict:
        if isinstance(self.verdict, Exception):
            raise self.verdict
        return self.verdict


def gate_spans(lines):
    return [line for line in lines() if line["message"] == "span"]


async def test_a_decision_is_a_span_with_gate_decision_risk_and_subject_digest(log_output):
    _, lines = log_output

    await decide("tool", SUBJECT, FixedClassifier(Verdict("allow", "low", "fine")))

    (line,) = gate_spans(lines)
    assert line["span_name"] == "gate.decision" and line["status"] == "ok"
    assert (line["gate"], line["decision"], line["risk"]) == ("tool", "allow", "low")
    assert line["subject_size"] == len(SUBJECT) and len(line["subject_hash"]) == 16
    assert SUBJECT not in str(line)


async def test_the_span_reports_the_final_decision_after_failing_closed(log_output):
    _, lines = log_output

    verdict = await decide("tool", SUBJECT, FixedClassifier(RuntimeError("boom")))

    (line,) = gate_spans(lines)
    assert (line["decision"], line["risk"]) == (verdict.decision, "high")
    assert SUBJECT not in str(line)


async def test_the_existing_decision_log_line_stays(log_output):
    _, lines = log_output

    await decide("tool", SUBJECT, FixedClassifier(Verdict("allow", "low", "fine")))

    assert any(line["message"] == "tool gate decision" for line in lines())
