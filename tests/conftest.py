import io
import json
import logging
import os
import subprocess
import sys
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import pytest

from june.config import Settings
from june.observability import configure_logging

LogLines = Callable[[], list[dict[str, Any]]]

REPO_ROOT = Path(__file__).resolve().parent.parent


LIVE_TEST_PREFIX = "JUNE_LIVE_"  # opt-in switches for live contract tests, not app settings


def _is_app_setting(name: str) -> bool:
    return name.startswith("JUNE_") and not name.startswith(LIVE_TEST_PREFIX)


@pytest.fixture(autouse=True)
def _hermetic_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    """Keep the developer's shell and `.env` out of every test.

    Without this, a local `.env` that selects real providers (and holds real keys) makes
    tests call real endpoints and fail. Tests that need a setting pass it explicitly.
    """
    for name in [name for name in os.environ if _is_app_setting(name)]:
        monkeypatch.delenv(name)
    monkeypatch.setitem(Settings.model_config, "env_file", None)


@pytest.fixture(autouse=True)
def _isolated_workspace(
    tmp_path_factory: pytest.TempPathFactory,
    monkeypatch: pytest.MonkeyPatch,
    _hermetic_settings: None,
):
    """Keep `build_agent` from creating ./workspace in the repository."""
    monkeypatch.setenv("JUNE_WORKSPACE_DIR", str(tmp_path_factory.mktemp("workspace")))


@pytest.fixture
def run_june(tmp_path: Path):
    """Run `python -m june` as a subprocess with an isolated environment."""

    def _run(**env_overrides: str) -> subprocess.CompletedProcess[str]:
        env = {k: v for k, v in os.environ.items() if not k.startswith("JUNE_")}
        env.update(env_overrides)
        return subprocess.run(
            [sys.executable, "-m", "june"],
            capture_output=True,
            text=True,
            env=env,
            cwd=tmp_path,
            check=False,
        )

    return _run


@pytest.fixture
def log_output() -> Iterator[tuple[io.StringIO, LogLines]]:
    """Configure june logging into memory; yield the stream and a JSON-line parser."""
    stream = io.StringIO()
    configure_logging("DEBUG", stream=stream)

    def lines() -> list[dict[str, Any]]:
        return [json.loads(line) for line in stream.getvalue().splitlines()]

    yield stream, lines
    june_logger = logging.getLogger("june")
    june_logger.handlers.clear()
    june_logger.setLevel(logging.NOTSET)
