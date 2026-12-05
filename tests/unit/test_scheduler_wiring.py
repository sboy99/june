import asyncio
import importlib
from datetime import UTC, datetime, timedelta

import pytest

from fake_mcp import FakeMcpTransport
from june.agent import Agent, build_agent, start_mcp_servers, stop_mcp_servers
from june.config import McpServerConfig, Settings
from june.llm import ChatResponse, Message, ToolCall, Usage
from june.runtime import LoopStop
from june.scheduling import Job
from june.shared import SystemClock, UuidGenerator

pytestmark = pytest.mark.unit

cli = importlib.import_module("june.interfaces.cli.main")


def make_app(tmp_path, *servers, **overrides) -> Agent:
    persona = tmp_path / "SOUL.md"
    persona.write_text("be kind", encoding="utf-8")
    return build_agent(
        Settings(
            persona_path=persona,
            data_dir=tmp_path / "data",
            workspace_dir=tmp_path / "ws",
            sandbox_backend="local",
            mcp_servers=tuple(McpServerConfig(name=n, command="x") for n in servers),
            **overrides,
        )
    )


async def add_job(app: Agent, prompt: str = "do the thing") -> None:
    job = Job.create(
        user_id="u1",
        name="n",
        prompt=prompt,
        schedule="@every 1m",
        clock=SystemClock(),
        ids=UuidGenerator(),
    )
    await app.job_store.add(job)


def due() -> datetime:
    return datetime.now(UTC) + timedelta(hours=1)


def test_scheduler_settings_have_documented_defaults(tmp_path):
    settings = make_app(tmp_path).settings

    assert settings.scheduler_max_concurrent == 3
    assert settings.scheduler_poll_seconds == 30
    assert settings.scheduler_shutdown_grace_seconds == 30
    budget = settings.scheduled_budget
    assert (budget.max_steps, budget.max_total_tokens, budget.max_seconds) == (10, 50000, 120)


async def test_app_runs_a_due_job_through_the_runner(tmp_path):
    app = make_app(tmp_path)
    await add_job(app)

    runs = await app.job_runner.run_once(due())

    assert [run.outcome for run in runs] == [LoopStop.ANSWERED.value]
    assert await app.run_store.list_recent(runs[0].job_id, 10) == runs


async def test_scheduled_run_uses_the_scheduled_budget(tmp_path):
    app = make_app(tmp_path, scheduled_max_steps=1)
    call = ToolCall(id="c1", name="read_file", arguments={"path": "x"})
    looping = ChatResponse(
        message=Message.assistant(tool_calls=(call,)),
        stop_reason="tool_use",
        usage=Usage(input_tokens=1, output_tokens=1),
        model="mock",
    )
    object.__setattr__(app.chat_model, "_steps", iter([looping, looping, "never reached"]))
    await add_job(app)

    runs = await app.job_runner.run_once(due())

    assert [run.outcome for run in runs] == [LoopStop.MAX_STEPS.value]


async def test_scheduled_run_sees_mcp_tools_after_servers_start(tmp_path):
    app = make_app(tmp_path, "docs")

    async def connect(config, workspace):
        return FakeMcpTransport("docs")

    started = await start_mcp_servers(app, connect)
    await add_job(started)
    await started.job_runner.run_once(due())
    await stop_mcp_servers(started)

    tools = {spec.name for spec in started.chat_model.calls[-1].tools}
    assert any(name.startswith("mcp__docs__") for name in tools)


async def test_scheduled_run_sees_the_remember_tool(tmp_path):
    app = make_app(tmp_path)
    await add_job(app)

    await app.job_runner.run_once(due())

    assert "remember" in {spec.name for spec in app.chat_model.calls[-1].tools}


async def test_scheduler_starts_servers_runs_the_loop_and_stops_them(tmp_path, monkeypatch):
    app = make_app(tmp_path, "docs", scheduler_poll_seconds=0.01)
    transport = FakeMcpTransport("docs")

    async def connect(config, workspace):
        return transport

    real_start = cli.start_mcp_servers
    monkeypatch.setattr(cli, "start_mcp_servers", lambda a: real_start(a, connect))
    await add_job(app)

    task = asyncio.ensure_future(cli._run_scheduler(app))
    await asyncio.sleep(0.2)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task

    assert transport.closed


async def test_a_scheduled_run_logs_one_run_metrics_line(tmp_path, log_output):
    _, lines = log_output
    app = make_app(tmp_path)
    await add_job(app)

    await app.job_runner.run_once(due())

    emitted = [entry for entry in lines() if entry["message"] == "run_metrics"]
    assert len(emitted) == 1 and emitted[0]["model_calls"] == 1
