import pytest

from june import config
from june.memory.domain import EventKind
from june.shared import ConfigError

pytestmark = pytest.mark.unit


def test_affect_defaults_match_the_spec(monkeypatch):
    for name in list(__import__("os").environ):
        if name.startswith("JUNE_AFFECT_"):
            monkeypatch.delenv(name)

    settings = config.Settings(_env_file=None)

    assert settings.affect_enabled is True
    assert (settings.affect_baseline_valence, settings.affect_baseline_arousal) == (0.1, 0.3)
    assert (settings.affect_initial_rapport, settings.affect_initial_trust) == (0.3, 0.5)
    assert settings.affect_mood_half_life_hours == 6
    assert (settings.affect_rapport_cap, settings.affect_trust_cap) == (0.15, 0.10)
    table = settings.affect_appraisal_table
    assert table.rule_for(EventKind.THANKED).rapport == pytest.approx(0.1)
    assert table.rule_for(EventKind.RUDE).valence == pytest.approx(-0.2)
    assert table.rule_for(EventKind.RUDE).arousal == pytest.approx(0.2)


@pytest.mark.parametrize(
    ("name", "value", "field"),
    [
        ("JUNE_AFFECT_RAPPORT_CAP", "1.5", "affect_rapport_cap"),
        ("JUNE_AFFECT_TRUST_CAP", "-0.1", "affect_trust_cap"),
        ("JUNE_AFFECT_MOOD_HALF_LIFE_HOURS", "0", "affect_mood_half_life_hours"),
        ("JUNE_AFFECT_BASELINE_VALENCE", "2", "affect_baseline_valence"),
        ("JUNE_AFFECT_BASELINE_AROUSAL", "-1", "affect_baseline_arousal"),
        ("JUNE_AFFECT_INITIAL_RAPPORT", "5", "affect_initial_rapport"),
        ("JUNE_AFFECT_APPRAISALS", '{"rude": {"valence": -5}}', "affect_appraisals"),
        ("JUNE_AFFECT_APPRAISALS", '{"rude": {"mood": 1}}', "affect_appraisals"),
        ("JUNE_AFFECT_APPRAISALS", '{"grumpy": {"valence": -1}}', "affect_appraisals"),
    ],
)
def test_invalid_affect_settings_fail_with_one_line_naming_them(monkeypatch, name, value, field):
    monkeypatch.setenv(name, value)

    with pytest.raises(ConfigError) as caught:
        config.load_settings()

    assert field in str(caught.value)
    assert len(str(caught.value).splitlines()) == 1


def test_bad_appraisal_json_is_a_one_line_config_error(monkeypatch):
    monkeypatch.setenv("JUNE_AFFECT_APPRAISALS", "{not json")

    with pytest.raises(ConfigError) as caught:
        config.load_settings()

    assert len(str(caught.value).splitlines()) == 1


def test_appraisals_replace_only_the_kinds_they_name(monkeypatch):
    monkeypatch.setenv("JUNE_AFFECT_APPRAISALS", '{"rude": {"rapport": -0.4}}')

    table = config.load_settings().affect_appraisal_table

    assert table.rule_for(EventKind.RUDE).rapport == -0.4
    assert table.rule_for(EventKind.RUDE).valence == 0.0
    assert table.rule_for(EventKind.THANKED).rapport == pytest.approx(0.1)


def test_affect_can_be_switched_off(monkeypatch):
    monkeypatch.setenv("JUNE_AFFECT_ENABLED", "false")

    assert config.load_settings().affect_enabled is False
