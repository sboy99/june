import importlib
import importlib.metadata
import io
from pathlib import Path

import pytest

from june import composition
from june.interfaces.cli import main
from june.shared import (
    AdapterError,
    AgentError,
    BudgetExceeded,
    DomainError,
    SafetyDenied,
    ToolError,
    TransientAdapterError,
)

pytestmark = pytest.mark.unit

cli = importlib.import_module("june.interfaces.cli.main")

VERSION = importlib.metadata.version("june")


class Streams:
    def __init__(self) -> None:
        self.stdin = io.StringIO()
        self.stdout = io.StringIO()
        self.stderr = io.StringIO()

    def run(self, *argv: str) -> int:
        return main(list(argv), self.stdin, self.stdout, self.stderr)


@pytest.fixture
def streams() -> Streams:
    return Streams()


@pytest.fixture
def persona(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    path = tmp_path / "SOUL.md"
    path.write_text("x" * 42, encoding="utf-8")
    monkeypatch.setenv("JUNE_PERSONA_PATH", str(path))
    monkeypatch.setenv("JUNE_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("JUNE_SANDBOX_BACKEND", "local")
    return path


def test_bare_june_prints_only_the_readiness_line_and_exits_zero(persona, streams):
    code = streams.run()

    assert code == 0
    assert streams.stdout.getvalue() == f"june {VERSION} ready (persona: 42 chars)\n"
    assert streams.stderr.getvalue() == ""


def test_missing_persona_exits_3_with_one_formatted_stderr_line(persona, streams):
    persona.unlink()

    code = streams.run()

    assert code == 3
    assert streams.stdout.getvalue() == ""
    lines = streams.stderr.getvalue().splitlines()
    assert len(lines) == 1
    assert lines[0].startswith("june: error: ")
    assert str(persona) in lines[0]
    assert lines[0].endswith(" [persona_not_found]")


def test_invalid_log_level_exits_3_with_one_line_naming_the_setting(persona, streams, monkeypatch):
    monkeypatch.setenv("JUNE_LOG_LEVEL", "LOUD")

    code = streams.run()

    assert code == 3
    lines = streams.stderr.getvalue().splitlines()
    assert len(lines) == 1
    assert "LOUD" in lines[0]
    assert lines[0].endswith(" [config_error]")


def fail_boot_with(monkeypatch: pytest.MonkeyPatch, error: BaseException) -> None:
    def boom(_settings):
        raise error

    monkeypatch.setattr(cli, "build_app", boom)


@pytest.mark.parametrize(
    ("error", "expected_exit"),
    [
        (AgentError("x"), 1),
        (DomainError("x"), 1),
        (ToolError("x"), 1),
        (AdapterError("x"), 1),
        (TransientAdapterError("x"), 1),
        (SafetyDenied("x"), 4),
        (BudgetExceeded("x"), 5),
    ],
)
def test_exit_code_follows_the_table_and_inherits_from_the_nearest_ancestor(
    persona, streams, monkeypatch, error, expected_exit
):
    fail_boot_with(monkeypatch, error)

    assert streams.run() == expected_exit
    assert streams.stderr.getvalue().startswith(f"june: error: x [{error.code}]")


def test_retryable_error_says_so(persona, streams, monkeypatch):
    fail_boot_with(monkeypatch, TransientAdapterError("model busy"))

    streams.run()

    assert streams.stderr.getvalue() == "june: error: model busy [adapter_transient] (retryable)\n"


def test_error_message_has_whitespace_collapsed_to_one_line(persona, streams, monkeypatch):
    fail_boot_with(monkeypatch, DomainError("first\n\n  second\tthird"))

    streams.run()

    assert streams.stderr.getvalue() == "june: error: first second third [domain_error]\n"


def test_error_message_is_cut_at_500_characters(persona, streams, monkeypatch):
    fail_boot_with(monkeypatch, DomainError("a" * 600))

    streams.run()

    assert streams.stderr.getvalue() == f"june: error: {'a' * 500} [domain_error]\n"


def test_unexpected_exception_is_one_line_with_type_only_and_exits_70(
    persona, streams, monkeypatch
):
    fail_boot_with(monkeypatch, RuntimeError("secret detail"))

    code = streams.run()

    assert code == 70
    assert streams.stdout.getvalue() == ""
    assert streams.stderr.getvalue() == "june: internal error: RuntimeError\n"


def test_unexpected_exception_logs_a_traceback_at_debug_level(persona, streams, monkeypatch):
    monkeypatch.setenv("JUNE_LOG_LEVEL", "DEBUG")
    fail_boot_with(monkeypatch, RuntimeError("secret detail"))

    code = streams.run()

    stderr = streams.stderr.getvalue()
    assert code == 70
    assert stderr.splitlines()[-1] == "june: internal error: RuntimeError"
    assert "Traceback" in stderr
    assert "secret detail" in stderr


@pytest.mark.parametrize("argv", [("frobnicate",), ("--nope",), ("jobs", "bogus"), ("jobs",)])
def test_unknown_command_or_bad_argument_prints_usage_and_exits_2(persona, streams, argv):
    persona.unlink()  # a usage error must not reach app work, which would fail with exit 3

    code = streams.run(*argv)

    assert code == 2
    assert streams.stdout.getvalue() == ""
    assert "usage:" in streams.stderr.getvalue()


def test_help_exits_0_and_lists_the_exit_codes(persona, streams):
    code = streams.run("--help")

    assert code == 0
    assert streams.stderr.getvalue() == ""
    help_text = streams.stdout.getvalue()
    for row in ("2  usage", "3  config", "4  safety", "5  budget", "70  internal"):
        assert row in help_text


def test_version_exits_0_and_prints_the_version(persona, streams):
    code = streams.run("--version")

    assert code == 0
    assert streams.stdout.getvalue() == f"june {VERSION}\n"


def test_jobs_add_and_list_print_to_the_injected_stdout(persona, streams):
    added = streams.run(
        "jobs",
        "add",
        "--user",
        "u1",
        "--name",
        "brief",
        "--schedule",
        "@every 1h",
        "--prompt",
        "hi",
    )
    listed = streams.run("jobs", "list", "--user", "u1")

    lines = streams.stdout.getvalue().splitlines()
    assert (added, listed) == (0, 0)
    assert lines[0].startswith("added ")
    assert lines[1].split("\t")[1:5] == ["brief", "prompt", "@every 1h", "enabled"]
    assert streams.stderr.getvalue() == ""


def test_jobs_remove_of_an_unknown_job_is_a_domain_error_exiting_1(persona, streams):
    code = streams.run("jobs", "remove", "--user", "u1", "ghost")

    assert code == 1
    assert streams.stdout.getvalue() == ""
    assert streams.stderr.getvalue() == "june: error: no job 'ghost' for user 'u1' [domain_error]\n"


def test_scheduler_failure_uses_the_shared_rendering_and_exit_codes(persona, streams, monkeypatch):
    async def fail_to_start(_app):
        raise BudgetExceeded("no budget left")

    monkeypatch.setattr(cli, "start_mcp_servers", fail_to_start)

    code = streams.run("scheduler")

    assert code == 5
    assert streams.stdout.getvalue() == ""
    assert streams.stderr.getvalue() == "june: error: no budget left [budget_exceeded]\n"


class FailingModel:
    async def complete(self, messages, *, tools=(), max_tokens=None):
        raise TransientAdapterError("model is down")


def test_a_failing_model_adapter_is_a_runtime_failure_exiting_1(persona, streams, monkeypatch):
    monkeypatch.setattr(composition, "build_chat_model", lambda _settings: FailingModel())

    code = streams.run("ask", "hello")

    assert code == 1
    assert streams.stdout.getvalue() == ""
    assert streams.stderr.getvalue().endswith(
        "june: error: turn stopped: model_error [adapter_transient]\n"
    )


def test_package_main_is_reexport_of_main_module() -> None:
    # Arrange
    module = importlib.import_module("june.interfaces.cli.main")

    # Act
    package_main = importlib.import_module("june.interfaces.cli").main

    # Assert
    assert package_main is module.main
