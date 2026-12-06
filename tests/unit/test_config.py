from pathlib import Path

import pytest
from pydantic import ValidationError

from june import config
from june.shared import ConfigError

pytestmark = pytest.mark.unit


def test_invalid_settings_are_reported_as_a_config_error(monkeypatch):
    class StrictSettings(config.Settings):
        max_steps: int = 1

    monkeypatch.setattr(config, "Settings", StrictSettings)
    monkeypatch.setenv("JUNE_MAX_STEPS", "not-a-number")

    with pytest.raises(ConfigError) as caught:
        config.load_settings()

    assert "max_steps" in str(caught.value)
    assert len(str(caught.value).splitlines()) == 1


def test_valid_settings_load(monkeypatch):
    monkeypatch.setenv("JUNE_LOG_LEVEL", "DEBUG")

    assert config.load_settings().log_level == "DEBUG"


PLANTED_KEY = "sk-planted-secret-1234567890"
SETTING_ENV_VARS = (
    "JUNE_LLM_PROVIDER",
    "JUNE_LLM_MODEL",
    "JUNE_LLM_API_KEY",
    "JUNE_LLM_BASE_URL",
    "JUNE_LLM_TIMEOUT_SECONDS",
    "JUNE_LLM_MAX_RETRIES",
)


@pytest.fixture(autouse=True)
def clean_model_env(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    for name in SETTING_ENV_VARS:
        monkeypatch.delenv(name, raising=False)


def test_defaults_use_the_mock_provider_without_a_key():
    settings = config.load_settings()

    assert settings.llm_provider == "mock"
    assert settings.llm_api_key is None
    assert settings.llm_timeout_seconds == 30
    assert settings.llm_max_retries == 2


@pytest.mark.parametrize(
    ("name", "value", "field"),
    [
        ("JUNE_LLM_PROVIDER", "anthropc", "llm_provider"),
        ("JUNE_LLM_TIMEOUT_SECONDS", "0", "llm_timeout_seconds"),
        ("JUNE_LLM_TIMEOUT_SECONDS", "abc", "llm_timeout_seconds"),
        ("JUNE_LLM_MAX_RETRIES", "-1", "llm_max_retries"),
        ("JUNE_LLM_MAX_RETRIES", "11", "llm_max_retries"),
    ],
)
def test_invalid_model_setting_fails_with_one_line_naming_it(monkeypatch, name, value, field):
    monkeypatch.setenv(name, value)

    with pytest.raises(ConfigError) as caught:
        config.load_settings()

    assert field in str(caught.value)
    assert len(str(caught.value).splitlines()) == 1


def test_openai_without_api_key_fails_at_startup(monkeypatch):
    monkeypatch.setenv("JUNE_LLM_PROVIDER", "openai")
    monkeypatch.setenv("JUNE_LLM_MODEL", "gpt-4o-mini")

    with pytest.raises(ConfigError) as caught:
        config.load_settings()

    assert "JUNE_LLM_API_KEY" in str(caught.value)
    assert len(str(caught.value).splitlines()) == 1


def test_openai_with_blank_model_fails_at_startup(monkeypatch):
    monkeypatch.setenv("JUNE_LLM_PROVIDER", "openai")
    monkeypatch.setenv("JUNE_LLM_API_KEY", PLANTED_KEY)
    monkeypatch.setenv("JUNE_LLM_MODEL", "  ")

    with pytest.raises(ConfigError) as caught:
        config.load_settings()

    assert "JUNE_LLM_MODEL" in str(caught.value)
    assert PLANTED_KEY not in str(caught.value)


def test_openai_with_key_and_model_loads(monkeypatch):
    monkeypatch.setenv("JUNE_LLM_PROVIDER", "openai")
    monkeypatch.setenv("JUNE_LLM_MODEL", "gpt-4o-mini")
    monkeypatch.setenv("JUNE_LLM_API_KEY", PLANTED_KEY)

    settings = config.load_settings()

    assert settings.llm_api_key.get_secret_value() == PLANTED_KEY


def test_api_key_never_appears_in_repr_or_str(monkeypatch):
    monkeypatch.setenv("JUNE_LLM_API_KEY", PLANTED_KEY)

    settings = config.load_settings()

    assert PLANTED_KEY not in repr(settings)
    assert PLANTED_KEY not in str(settings)


def test_api_key_never_appears_in_validation_errors(monkeypatch):
    monkeypatch.setenv("JUNE_LLM_API_KEY", PLANTED_KEY)
    monkeypatch.setenv("JUNE_LLM_MAX_RETRIES", "99")

    with pytest.raises(ConfigError) as caught:
        config.load_settings()

    assert PLANTED_KEY not in str(caught.value)


def test_settings_are_immutable():
    settings = config.load_settings()

    with pytest.raises(ValidationError):
        settings.llm_model = "other"


def test_env_example_lists_every_setting():
    example = (Path(__file__).parents[2] / ".env.example").read_text()
    listed = {line.split("=", 1)[0] for line in example.splitlines() if "=" in line}

    expected = {f"JUNE_{name.upper()}" for name in config.Settings.model_fields}

    assert expected <= listed


def test_sandbox_defaults_are_the_safe_ones():
    settings = config.Settings(_env_file=None)

    assert settings.sandbox_backend == "docker"
    assert settings.sandbox_image == "python:3.12-slim"
    assert settings.sandbox_timeout_seconds == 30.0


def test_sandbox_settings_come_from_the_environment(monkeypatch):
    monkeypatch.setenv("JUNE_SANDBOX_BACKEND", "local")
    monkeypatch.setenv("JUNE_SANDBOX_IMAGE", "alpine:3")
    monkeypatch.setenv("JUNE_SANDBOX_TIMEOUT_SECONDS", "5")

    settings = config.load_settings()

    assert (settings.sandbox_backend, settings.sandbox_image) == ("local", "alpine:3")
    assert settings.sandbox_timeout_seconds == 5.0


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("JUNE_SANDBOX_BACKEND", "podman"),
        ("JUNE_SANDBOX_TIMEOUT_SECONDS", "0"),
        ("JUNE_SANDBOX_TIMEOUT_SECONDS", "-1"),
        ("JUNE_SANDBOX_TIMEOUT_SECONDS", "601"),
        ("JUNE_SANDBOX_IMAGE", ""),
        ("JUNE_SANDBOX_IMAGE", "-v/:/host"),
    ],
)
def test_invalid_sandbox_settings_are_config_errors(monkeypatch, name, value):
    monkeypatch.setenv(name, value)

    with pytest.raises(ConfigError):
        config.load_settings()


def test_user_id_defaults_to_default_and_rejects_a_blank_value(monkeypatch):
    monkeypatch.delenv("JUNE_USER_ID", raising=False)
    assert config.load_settings().user_id == "default"

    monkeypatch.setenv("JUNE_USER_ID", "  ")
    with pytest.raises(ConfigError):
        config.load_settings()


def test_recall_defaults_and_overrides(monkeypatch):
    defaults = config.load_settings()
    monkeypatch.setenv("JUNE_RECALL_WEIGHT_RECENCY", "0.5")
    monkeypatch.setenv("JUNE_RECALL_HALF_LIFE_DAYS", "7")

    settings = config.load_settings()

    assert (
        defaults.recall_weight_relevance,
        defaults.recall_weight_recency,
        defaults.recall_weight_importance,
        defaults.recall_half_life_days,
    ) == (0.6, 0.25, 0.15, 30.0)
    assert settings.recall_weight_recency == 0.5
    assert settings.recall_half_life_days == 7


@pytest.mark.parametrize("name", ["RELEVANCE", "RECENCY", "IMPORTANCE"])
def test_a_negative_recall_weight_is_rejected(monkeypatch, name):
    monkeypatch.setenv(f"JUNE_RECALL_WEIGHT_{name}", "-0.1")

    with pytest.raises(ConfigError):
        config.load_settings()


def test_all_zero_recall_weights_are_rejected(monkeypatch):
    for name in ("RELEVANCE", "RECENCY", "IMPORTANCE"):
        monkeypatch.setenv(f"JUNE_RECALL_WEIGHT_{name}", "0")

    with pytest.raises(ConfigError):
        config.load_settings()


def test_route_importance_threshold_default_and_override(monkeypatch):
    assert config.load_settings().route_importance_threshold == 0.7
    monkeypatch.setenv("JUNE_ROUTE_IMPORTANCE_THRESHOLD", "0.9")

    assert config.load_settings().route_importance_threshold == 0.9


@pytest.mark.parametrize("value", ["-0.1", "1.1"])
def test_route_importance_threshold_outside_unit_range_is_rejected(monkeypatch, value):
    monkeypatch.setenv("JUNE_ROUTE_IMPORTANCE_THRESHOLD", value)

    with pytest.raises(ConfigError):
        config.load_settings()


def test_tone_settings_default_to_firm_with_emotions_on():
    settings = config.Settings()

    assert settings.emotions_enabled is True
    assert settings.effective_tone_cap == "firm"


@pytest.mark.parametrize("value", ["none", "mild", "firm"])
def test_tone_cap_is_read_from_the_environment(monkeypatch, value):
    monkeypatch.setenv("JUNE_TONE_MAX_INTENSITY", value)

    assert config.load_settings().effective_tone_cap == value


def test_emotions_off_forces_the_cap_to_none(monkeypatch):
    monkeypatch.setenv("JUNE_EMOTIONS_ENABLED", "false")

    assert config.load_settings().effective_tone_cap == "none"


def test_unknown_tone_intensity_fails_at_startup(monkeypatch):
    monkeypatch.setenv("JUNE_TONE_MAX_INTENSITY", "furious")

    with pytest.raises(ConfigError) as caught:
        config.load_settings()

    assert "tone_max_intensity" in str(caught.value)
