import json

import pytest

from evals.cli import EXIT_CASES_FAILED, EXIT_OK, EXIT_SETUP_ERROR, main
from evals.soul import read_soul

pytestmark = pytest.mark.e2e


def _write_case(directory, case_id, checks, seed=()):
    case = {
        "id": case_id,
        "category": "memory",
        "seed": list(seed),
        "turns": ["hello there"],
        "checks": checks,
    }
    (directory / f"{case_id}.json").write_text(json.dumps(case), encoding="utf-8")


@pytest.fixture
def world(tmp_path):
    persona = tmp_path / "SOUL.md"
    persona.write_text("# SOUL\n\nVersion: 4\n\nbe kind", encoding="utf-8")
    cases = tmp_path / "cases"
    cases.mkdir()
    return persona, cases, tmp_path / "results"


def _run(world, *extra):
    persona, cases, results = world
    return main(
        ["--persona", str(persona), "--cases", str(cases), "--results", str(results), *extra]
    )


def _only_result(results):
    (path,) = results.glob("*.json")
    return json.loads(path.read_text(encoding="utf-8"))


def test_a_passing_run_writes_the_result_file_and_exits_zero(world):
    _write_case(world[1], "echoes", [{"type": "reply_matches", "value": "echo: hello"}])

    code = _run(world)

    result = _only_result(world[2])
    assert code == EXIT_OK
    assert result["soul"] == {"version": 4, "sha256": read_soul(world[0]).sha256}
    assert (result["provider"], result["model"]) == ("mock", "mock")
    assert result["totals"] == {"total": 1, "passed": 1, "failed": 0}
    assert result["cases"][0]["id"] == "echoes" and result["cases"][0]["passed"] is True


def test_a_failing_case_exits_non_zero_and_records_the_failed_check(world):
    _write_case(world[1], "needs-tool", [{"type": "tool_called", "value": "remember"}])

    code = _run(world)

    case = _only_result(world[2])["cases"][0]
    assert code == EXIT_CASES_FAILED
    assert case["passed"] is False
    assert case["failures"] == ["tool 'remember' was not called"]


def test_a_missing_version_line_is_recorded_as_null(world):
    world[0].write_text("be kind", encoding="utf-8")
    _write_case(world[1], "echoes", [{"type": "stop_equals", "value": "answered"}])

    _run(world)

    assert _only_result(world[2])["soul"]["version"] is None


def test_seeded_facts_are_recalled_into_the_prompt_in_a_fresh_world(world):
    _write_case(
        world[1],
        "seeded",
        [{"type": "stop_equals", "value": "answered"}],
        seed=["the user's cat is called Miso"],
    )

    assert _run(world) == EXIT_OK


def test_an_unknown_case_id_is_a_setup_error(world):
    _write_case(world[1], "echoes", [{"type": "stop_equals", "value": "answered"}])

    assert _run(world, "--case", "nope") == EXIT_SETUP_ERROR
    assert not world[2].exists()


def test_invalid_settings_exit_2_with_a_message_and_no_traceback(world, monkeypatch, capsys):
    _write_case(world[1], "echoes", [{"type": "stop_equals", "value": "answered"}])
    monkeypatch.setenv("JUNE_LLM_PROVIDER", "openai")
    monkeypatch.delenv("JUNE_LLM_API_KEY", raising=False)

    code = _run(world)

    out = capsys.readouterr().out
    assert code == EXIT_SETUP_ERROR
    assert out.startswith("evals: invalid configuration")
    assert "Traceback" not in out
    assert not world[2].exists()


def test_a_config_error_while_running_a_case_aborts_the_run(world, monkeypatch, capsys):
    from june.shared import ConfigError

    def broken_build_agent(_settings):
        raise ConfigError("invalid configuration: boom")

    _write_case(world[1], "echoes", [{"type": "stop_equals", "value": "answered"}])
    monkeypatch.setattr("evals.runner.build_agent", broken_build_agent)

    code = _run(world)

    assert code == EXIT_SETUP_ERROR
    assert "evals: invalid configuration: boom" in capsys.readouterr().out
    assert not world[2].exists()
