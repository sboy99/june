import dataclasses

import pytest

from june.config import (
    DEFAULT_RUN_TIMEOUT_SECONDS,
    DEFAULT_SCHEDULER_MAX_CONCURRENT,
    DEFAULT_SCHEDULER_POLL_SECONDS,
    DEFAULT_SCHEDULER_SHUTDOWN_GRACE_SECONDS,
    RUN_TIMEOUT_MARGIN_SECONDS,
    Settings,
)
from june.scheduling import SchedulerConfig

VALID = {
    "max_concurrent": 2,
    "poll_seconds": 1.0,
    "shutdown_grace_seconds": 0.0,
    "run_timeout_seconds": 10.0,
}


def test_holds_the_four_scheduler_settings_and_is_frozen():
    config = SchedulerConfig(**VALID)

    assert (config.max_concurrent, config.poll_seconds) == (2, 1.0)
    assert (config.shutdown_grace_seconds, config.run_timeout_seconds) == (0.0, 10.0)
    with pytest.raises(dataclasses.FrozenInstanceError):
        config.max_concurrent = 5  # type: ignore[misc]


@pytest.mark.parametrize(
    "field, value",
    [
        ("max_concurrent", 0),
        ("poll_seconds", 0),
        ("shutdown_grace_seconds", -1),
        ("run_timeout_seconds", 0),
    ],
)
def test_rejects_out_of_range_values(field, value):
    with pytest.raises(ValueError, match=field):
        SchedulerConfig(**{**VALID, field: value})


def test_settings_expose_a_scheduler_config_with_the_run_timeout_margin(tmp_path):
    settings = Settings(persona_path=tmp_path / "SOUL.md", data_dir=tmp_path)

    config = settings.scheduler_config

    assert config == SchedulerConfig(
        max_concurrent=DEFAULT_SCHEDULER_MAX_CONCURRENT,
        poll_seconds=DEFAULT_SCHEDULER_POLL_SECONDS,
        shutdown_grace_seconds=DEFAULT_SCHEDULER_SHUTDOWN_GRACE_SECONDS,
        run_timeout_seconds=DEFAULT_RUN_TIMEOUT_SECONDS,
    )
    assert config.run_timeout_seconds == (
        settings.scheduled_timeout_seconds + RUN_TIMEOUT_MARGIN_SECONDS
    )
