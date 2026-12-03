import pytest

from june import config
from june.shared import ConfigError

pytestmark = pytest.mark.unit


def test_defaults(monkeypatch):
    for name in ("TOOLS", "MAX_GOALS", "MAX_STEPS", "MAX_TOTAL_TOKENS", "TIMEOUT_SECONDS"):
        monkeypatch.delenv(f"JUNE_SUB_AGENT_{name}", raising=False)

    settings = config.Settings(_env_file=None)

    assert settings.sub_agent_tools == ("read_file", "web_fetch")
    assert settings.sub_agent_max_goals == 4
    assert settings.sub_agent_max_steps == 5
    assert settings.sub_agent_max_total_tokens > 0
    assert settings.sub_agent_timeout_seconds > 0


def test_allowlist_is_parsed_from_json(monkeypatch):
    monkeypatch.setenv("JUNE_SUB_AGENT_TOOLS", '["read_file", "mcp__docs__search"]')

    assert config.load_settings().sub_agent_tools == ("read_file", "mcp__docs__search")


def test_delegate_in_the_allowlist_is_rejected(monkeypatch):
    monkeypatch.setenv("JUNE_SUB_AGENT_TOOLS", '["read_file", "delegate"]')

    with pytest.raises(ConfigError, match="delegate"):
        config.load_settings()


def test_a_blank_allowlist_name_is_rejected(monkeypatch):
    monkeypatch.setenv("JUNE_SUB_AGENT_TOOLS", '["read_file", " "]')

    with pytest.raises(ConfigError):
        config.load_settings()


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("MAX_GOALS", "0"),
        ("MAX_GOALS", "100"),
        ("MAX_STEPS", "0"),
        ("MAX_STEPS", "100"),
        ("MAX_TOTAL_TOKENS", "0"),
        ("TIMEOUT_SECONDS", "0"),
        ("TIMEOUT_SECONDS", "100000"),
    ],
)
def test_out_of_bounds_values_are_a_config_error(monkeypatch, name, value):
    monkeypatch.setenv(f"JUNE_SUB_AGENT_{name}", value)

    with pytest.raises(ConfigError):
        config.load_settings()


def test_sub_agent_budget_is_built_from_the_settings():
    settings = config.Settings(
        _env_file=None,
        sub_agent_max_steps=3,
        sub_agent_max_total_tokens=500,
        sub_agent_timeout_seconds=9.0,
    )

    budget = settings.sub_agent_budget

    assert (budget.max_steps, budget.max_total_tokens, budget.max_seconds) == (3, 500, 9.0)
