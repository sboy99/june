"""Default numbers of the affect store; `JUNE_AFFECT_*` settings override them."""

from datetime import timedelta

from june.memory.domain.affect import AppraisalRule, AppraisalTable, EventKind

DEFAULT_BASELINE_VALENCE = 0.1
DEFAULT_BASELINE_AROUSAL = 0.3
DEFAULT_INITIAL_RAPPORT = 0.3
DEFAULT_INITIAL_TRUST = 0.5
DEFAULT_MOOD_HALF_LIFE = timedelta(hours=6)
DEFAULT_RAPPORT_CAP = 0.15
DEFAULT_TRUST_CAP = 0.10

DEFAULT_APPRAISAL_RULES = {
    EventKind.THANKED: AppraisalRule(rapport=0.1, trust=0.02, valence=0.15, arousal=0.05),
    EventKind.PRAISED: AppraisalRule(rapport=0.12, trust=0.03, valence=0.2, arousal=0.1),
    EventKind.APOLOGISED: AppraisalRule(rapport=0.05, trust=0.05, valence=0.05, arousal=-0.1),
    EventKind.SHARED_PERSONAL: AppraisalRule(rapport=0.1, trust=0.08, valence=0.05, arousal=0.05),
    EventKind.RUDE: AppraisalRule(rapport=-0.1, trust=-0.05, valence=-0.2, arousal=0.2),
    EventKind.DISMISSIVE: AppraisalRule(rapport=-0.08, trust=-0.04, valence=-0.1, arousal=0.0),
    EventKind.THREATENED: AppraisalRule(rapport=-0.15, trust=-0.15, valence=-0.3, arousal=0.3),
}


def default_appraisal_table() -> AppraisalTable:
    return AppraisalTable(DEFAULT_APPRAISAL_RULES)
