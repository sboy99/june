"""Chat turn -> `delegate` -> Sub-agents, on one scripted model, through the real composition."""

from collections.abc import Sequence

import pytest

from fake_mcp import FakeMcpTransport
from june import composition
from june.composition import build_app, start_mcp_servers
from june.config import McpServerConfig, Settings
from june.llm import ChatResponse, Message, ToolCall, ToolSpec, Usage
from june.runtime.application.sub_agent import HELPER_INSTRUCTION

pytestmark = pytest.mark.unit


class DelegatingModel:
    """Main agent: delegate two goals, then answer. Helper: call one tool, then answer."""

    def __init__(self, helper_tool: str = "read_file", helper_args=None) -> None:
        self.helper_tool = helper_tool
        self.helper_args = helper_args or {}
        self.main_calls: list[tuple[Sequence[Message], tuple[ToolSpec, ...]]] = []
        self.helper_calls: list[tuple[Sequence[Message], tuple[ToolSpec, ...]]] = []

    async def complete(self, messages, *, tools=(), max_tokens=None) -> ChatResponse:
        is_helper = messages[0].content == HELPER_INSTRUCTION
        (self.helper_calls if is_helper else self.main_calls).append((messages, tuple(tools)))
        has_tool_result = any(m.role == "tool" for m in messages)
        if is_helper:
            if not has_tool_result:
                return self._tool_use(self.helper_tool, self.helper_args)
            return self._answer(f"helper saw: {messages[-1].tool_result.content}")
        if not has_tool_result:
            return self._tool_use("delegate", {"goals": ["goal one", "goal two"]})
        return self._answer("all done")

    def _tool_use(self, name, arguments) -> ChatResponse:
        message = Message.assistant("", tool_calls=(ToolCall("c1", name, arguments),))
        return ChatResponse(message, "tool_use", Usage(1, 1), "m")

    def _answer(self, text: str) -> ChatResponse:
        return ChatResponse(Message.assistant(text), "end_turn", Usage(1, 1), "m")


def make_app(tmp_path, monkeypatch, model, **settings):
    persona = tmp_path / "SOUL.md"
    persona.write_text("be kind", encoding="utf-8")
    workspace = tmp_path / "ws"
    workspace.mkdir()
    (workspace / "note.txt").write_text("hello from the workspace", encoding="utf-8")
    monkeypatch.setattr(composition, "build_chat_model", lambda _: model)
    return build_app(
        Settings(
            persona_path=persona,
            data_dir=tmp_path / "data",
            workspace_dir=workspace,
            sandbox_backend="local",
            **settings,
        )
    )


def delegate_result(model) -> str:
    return model.main_calls[-1][0][-1].tool_result.content


async def ask(app, text="please delegate"):
    session = await app.chat_service.start_session("u1")
    return await app.chat_service.chat(session, text)


def test_build_app_registers_delegate_with_risk_low(tmp_path, monkeypatch):
    app = make_app(tmp_path, monkeypatch, DelegatingModel())

    assert app.tool_registry.risks["delegate"] == "low"


async def test_a_chat_turn_delegates_two_goals_and_gets_two_framed_results(tmp_path, monkeypatch):
    model = DelegatingModel("read_file", {"path": "note.txt"})
    app = make_app(tmp_path, monkeypatch, model)

    reply = await ask(app)

    assert reply.reply == "all done"
    assert "delegate" in {t.name for t in model.main_calls[0][1]}
    blocks = delegate_result(model).split("\n\n")
    assert [b.splitlines()[0] for b in blocks] == [
        "[untrusted sub-agent output for goal 1]",
        "[untrusted sub-agent output for goal 2]",
    ]
    assert all("hello from the workspace" in b for b in blocks)


async def test_helpers_get_no_history_persona_or_delegate_and_only_allowlisted_tools(
    tmp_path, monkeypatch
):
    model = DelegatingModel("read_file", {"path": "note.txt"})
    app = make_app(tmp_path, monkeypatch, model)

    await ask(app)

    assert len(model.helper_calls) == 4
    for messages, tools in model.helper_calls:
        assert [m.role for m in messages][:2] == ["system", "user"]
        assert "be kind" not in messages[0].content
        assert messages[1].content in {"goal one", "goal two"}
        assert [t.name for t in tools] == ["read_file", "web_fetch"]


async def test_a_high_risk_allowlisted_tool_is_denied_inside_a_helper_without_an_approver(
    tmp_path, monkeypatch
):
    model = DelegatingModel("run_command", {"command": "echo hi"})
    app = make_app(tmp_path, monkeypatch, model, sub_agent_tools=("read_file", "run_command"))

    await ask(app)

    assert "safety_denied" in delegate_result(model)
    assert "echo hi" not in delegate_result(model).replace("helper saw", "")


async def test_a_tool_outside_the_allowlist_is_unknown_to_the_helper(tmp_path, monkeypatch):
    model = DelegatingModel("write_file", {"path": "x.txt", "content": "y"})
    app = make_app(tmp_path, monkeypatch, model)

    await ask(app)

    assert "unknown tool: write_file" in delegate_result(model)
    assert not (tmp_path / "ws" / "x.txt").exists()


async def test_remember_is_unknown_to_a_helper_built_from_the_default_allowlist(
    tmp_path, monkeypatch
):
    model = DelegatingModel("remember", {"text": "I like tea"})
    app = make_app(tmp_path, monkeypatch, model)

    await ask(app)

    assert "remember" in app.tool_registry.risks
    assert "unknown tool: remember" in delegate_result(model)
    assert await app.vector_index.list(app.settings.user_id) == []


def mcp_app(tmp_path, monkeypatch, model, tools):
    return make_app(
        tmp_path,
        monkeypatch,
        model,
        sub_agent_tools=tools,
        mcp_servers=(McpServerConfig(name="docs", command="x"),),
    )


def connector(transport):
    async def connect(config, workspace):
        return transport

    return connect


async def test_helpers_see_an_mcp_tool_started_after_build_app_and_the_gate_denies_it(
    tmp_path, monkeypatch
):
    model = DelegatingModel("mcp__docs__search", {"q": "x"})
    transport = FakeMcpTransport("docs")
    app = mcp_app(tmp_path, monkeypatch, model, ("read_file", "mcp__docs__search"))
    started = await start_mcp_servers(app, connector(transport))

    await ask(started)

    assert any("mcp__docs__search" in {t.name for t in tools} for _, tools in model.helper_calls)
    assert "safety_denied" in delegate_result(model)
    assert transport.calls == []


async def test_the_main_loop_reaches_delegate_after_mcp_startup(tmp_path, monkeypatch):
    model = DelegatingModel("read_file", {"path": "note.txt"})
    app = mcp_app(tmp_path, monkeypatch, model, ("read_file",))
    started = await start_mcp_servers(app, connector(FakeMcpTransport("docs")))

    reply = await ask(started)

    assert reply.reply == "all done"
    assert "mcp__docs__search" in {t.name for t in model.main_calls[0][1]}


async def test_an_unregistered_allowlisted_name_is_warned_about_and_ignored(
    tmp_path, monkeypatch, caplog
):
    model = DelegatingModel("read_file", {"path": "note.txt"})

    with caplog.at_level("WARNING"):
        app = make_app(tmp_path, monkeypatch, model, sub_agent_tools=("read_file", "ghost"))
    await ask(app)

    assert "ghost" in caplog.text
    assert all("ghost" not in {t.name for t in tools} for _, tools in model.helper_calls)


async def test_an_mcp_allowlist_name_is_not_warned_about_before_servers_start(
    tmp_path, monkeypatch, caplog
):
    model = DelegatingModel()

    with caplog.at_level("WARNING"):
        mcp_app(tmp_path, monkeypatch, model, ("read_file", "mcp__docs__search"))

    assert "mcp__docs__search" not in caplog.text


async def test_a_still_missing_mcp_allowlist_name_is_warned_about_after_startup(
    tmp_path, monkeypatch, caplog
):
    app = mcp_app(tmp_path, monkeypatch, DelegatingModel(), ("read_file", "mcp__docs__gone"))

    with caplog.at_level("WARNING"):
        await start_mcp_servers(app, connector(FakeMcpTransport("docs")))

    assert "mcp__docs__gone" in caplog.text


async def test_a_non_mcp_unregistered_name_is_warned_about_even_when_servers_never_start(
    tmp_path, monkeypatch, caplog
):
    with caplog.at_level("WARNING"):
        mcp_app(tmp_path, monkeypatch, DelegatingModel(), ("read_file", "ghost"))

    assert "ghost" in caplog.text


async def test_sub_agent_usage_rolls_into_the_delegating_runs_metrics(
    tmp_path, monkeypatch, log_output
):
    _, lines = log_output
    model = DelegatingModel("read_file", {"path": "note.txt"})
    app = make_app(tmp_path, monkeypatch, model)

    await ask(app)

    (line,) = [entry for entry in lines() if entry["message"] == "run_metrics"]
    # 2 main-loop calls + 2 helpers x 2 calls, each Usage(1, 1)
    assert (line["model_calls"], line["input_tokens"], line["output_tokens"]) == (6, 6, 6)
    assert line["tool_calls"] == 3  # delegate + one read_file per helper
    snap = app.metrics.snapshot()
    assert snap.model_latency[("mock", "sub_agent")].count == 4
