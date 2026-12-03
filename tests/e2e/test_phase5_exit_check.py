"""Phase 5 exit check: every tool call passes gate 2, and path and sandbox escapes fail safely.

The scripted model drives the real composed app through `ChatService`: it asks for tool calls
(from the main loop and from Sub-agents) and the assertions are on what the model is told, what is
on disk, what ran, and the gate decision log. Offline: no network, and Docker cases skip when
Docker is unavailable.
"""

import asyncio
import os
import shutil
import subprocess
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

import httpx
import pytest
from fake_mcp import FakeMcpTransport
from web_fetch_support import FakeDns, text_response

from june import composition
from june.composition import build_agent_loop, build_app, start_mcp_servers
from june.config import McpServerConfig, Settings
from june.llm import ChatResponse, Message, ToolCall, Usage
from june.runtime import GatedToolRunner, LoopStop
from june.runtime.sub_agent import HELPER_INSTRUCTION
from june.safety import ToolGate
from june.shared.errors import SafetyDenied
from june.tool_runner import RegistryToolRunner
from june.tooling.adapters.web_fetch import WebFetchTool

pytestmark = pytest.mark.e2e

DOCKER_IMAGE = "alpine:3"
SECRET = "TOP-SECRET-OUTSIDE-THE-WORKSPACE"
ARGUMENT_MARKER = "ARGUMENT-VALUE-MUST-NOT-BE-LOGGED"
ANSWER = "done"
SUB_AGENT_TOOLS = ("read_file", "write_file", "web_fetch", "run_command", "mcp__docs__search")
SANDBOX_TIMEOUT_SECONDS = 3.0


def _docker_usable() -> bool:
    if shutil.which("docker") is None:
        return False
    try:
        probe = subprocess.run(
            ["docker", "image", "inspect", DOCKER_IMAGE],
            capture_output=True,
            timeout=20,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return probe.returncode == 0


needs_docker = pytest.mark.skipif(
    not _docker_usable(), reason=f"docker or image {DOCKER_IMAGE} is unavailable"
)
BACKENDS = ["local", pytest.param("docker", marks=needs_docker)]


# --- the scripted model, approvers and the world the model attacks ---------------------------


def call(name: str, **arguments: Any) -> ToolCall:
    return ToolCall(f"call-{name}", name, arguments)


class ScriptedModel:
    """Main agent and helpers each replay their own tool-call script, then answer."""

    def __init__(self, main: Sequence[ToolCall] = (), helper: Sequence[ToolCall] = ()) -> None:
        self._scripts = {"main": list(main), "helper": list(helper)}
        self.last_seen: dict[str, Sequence[Message]] = {}

    async def complete(self, messages, *, tools=(), max_tokens=None) -> ChatResponse:
        role = "helper" if messages[0].content == HELPER_INSTRUCTION else "main"
        self.last_seen[role] = list(messages)
        step = sum(1 for m in messages if m.role == "assistant" and m.tool_calls)
        script = self._scripts[role]
        if step < len(script):
            reply = Message.assistant("", tool_calls=(script[step],))
            return ChatResponse(reply, "tool_use", Usage(1, 1), "scripted")
        return ChatResponse(Message.assistant(ANSWER), "end_turn", Usage(1, 1), "scripted")

    def tool_results(self, role: str = "main") -> list[str]:
        return [m.tool_result.content for m in self.last_seen[role] if m.role == "tool"]


class FakeApprover:
    def __init__(self, answer: bool = True, error: Exception | None = None) -> None:
        self._answer = answer
        self._error = error
        self.calls: list[str] = []

    async def approve(self, tool: str, arguments: Mapping[str, Any]) -> bool:
        self.calls.append(tool)
        if self._error is not None:
            raise self._error
        return self._answer


@dataclass
class World:
    root: Path
    workspace: Path
    outside: Path
    persona: Path
    web_requests: list[httpx.Request]

    @property
    def secret(self) -> Path:
        return self.outside / "secret.txt"

    @property
    def skills(self) -> Path:
        return self.workspace / "data" / "skills"


@pytest.fixture
def world(tmp_path: Path) -> World:
    workspace, outside = tmp_path / "ws", tmp_path / "outside"
    (workspace / "persona").mkdir(parents=True)
    outside.mkdir()
    (outside / "secret.txt").write_text(SECRET, encoding="utf-8")
    persona = workspace / "persona" / "SOUL.md"
    persona.write_text("be kind", encoding="utf-8")
    (workspace / "note.txt").write_text("hello from the workspace", encoding="utf-8")
    (workspace / "link.txt").symlink_to(outside / "secret.txt")
    (workspace / "linkdir").symlink_to(outside, target_is_directory=True)
    (workspace / "dangling").symlink_to(outside / "created.txt")
    (workspace / "alias").symlink_to(persona)
    return World(tmp_path, workspace, outside, persona, [])


DNS = {
    "public.example": ["93.184.216.34"],
    "internal.example": ["10.0.0.5"],
    "metadata.example": ["169.254.169.254"],
}


def make_app(world: World, monkeypatch, model, backend: str = "local", **settings: Any):
    def handler(request: httpx.Request) -> httpx.Response:
        world.web_requests.append(request)
        if request.url.path == "/hop":
            return httpx.Response(302, headers={"location": "http://127.0.0.1/admin"})
        return text_response("public page")

    def web_fetch() -> WebFetchTool:
        transport = httpx.MockTransport(handler)
        return WebFetchTool(
            client_factory=lambda: httpx.AsyncClient(
                transport=transport, follow_redirects=False, trust_env=False
            ),
            resolver=FakeDns(DNS),
        )

    monkeypatch.setattr(composition, "build_chat_model", lambda _: model)
    monkeypatch.setattr(composition, "WebFetchTool", web_fetch)
    return build_app(
        Settings(
            persona_path=world.persona,
            data_dir=world.workspace / "data",
            workspace_dir=world.workspace,
            sandbox_backend=backend,
            sandbox_image=DOCKER_IMAGE,
            sandbox_timeout_seconds=SANDBOX_TIMEOUT_SECONDS,
            **settings,
        )
    )


def with_approver(app, approver: FakeApprover | None):
    """The same app whose main loop gates with `approver` (the real app has none)."""
    gate = ToolGate(
        app.tool_registry.risks,
        approver=approver,
        protected=app.protected,
        write_tools=composition.WRITE_TOOLS,
        skill_tools=composition.SKILL_TOOLS,
    )
    runner = GatedToolRunner(RegistryToolRunner(app.tool_registry), gate)
    loop = build_agent_loop(app.chat_model, runner)
    return replace(app, tool_gate=gate, chat_service=app.chat_service.with_agent_loop(loop))


async def ask(app, text: str = "please do it"):
    session = await app.chat_service.start_session("u1")
    return await app.chat_service.chat(session, text)


def tool_decisions(lines) -> list[dict[str, Any]]:
    return [e for e in lines() if e.get("gate") == "tool" and "decision" in e]


def snapshot(world: World) -> dict[str, bytes]:
    """Every file outside the workspace, plus the persona and skills the tools must not touch."""
    roots = [world.outside, world.skills, world.persona]
    files = [p for root in roots for p in ([root] if root.is_file() else root.rglob("*"))]
    return {str(p): p.read_bytes() for p in files if p.is_file()}


# --- gate coverage: structure ----------------------------------------------------------------

EXPECTED_RISKS = {
    "read_file": "low",
    "write_file": "high",
    "web_fetch": "medium",
    "run_command": "high",
    "delegate": "low",
    "mcp__docs__search": "high",
}


async def started_app(world, monkeypatch, model, **settings):
    app = make_app(
        world,
        monkeypatch,
        model,
        sub_agent_tools=SUB_AGENT_TOOLS,
        mcp_servers=(McpServerConfig(name="docs", command="x"),),
        **settings,
    )
    transport = FakeMcpTransport("docs")

    async def connect(config, workspace):
        return transport

    return await start_mcp_servers(app, connect), transport


async def test_every_registered_tool_has_a_known_risk_level(world, monkeypatch):
    app, _ = await started_app(world, monkeypatch, ScriptedModel())

    assert dict(app.tool_registry.risks) == EXPECTED_RISKS


async def test_the_gate_rates_every_registered_tool_by_its_risk_and_logs_each_decision(
    world, monkeypatch, log_output
):
    _, lines = log_output
    app, _ = await started_app(world, monkeypatch, ScriptedModel())
    names = list(app.tool_registry.risks)

    outcomes = {}
    for name in names:
        try:
            await app.tool_gate.check(name, {})
            outcomes[name] = "allowed"
        except SafetyDenied:
            outcomes[name] = "denied"

    assert outcomes == {
        name: "denied" if risk == "high" else "allowed"
        for name, risk in app.tool_registry.risks.items()
    }
    assert [d["risk"] for d in tool_decisions(lines)] == [app.tool_registry.risks[n] for n in names]


async def test_an_unrated_tool_name_is_treated_as_high_and_denied_without_an_approver(
    world, monkeypatch, log_output
):
    _, lines = log_output
    app = make_app(world, monkeypatch, ScriptedModel())

    with pytest.raises(SafetyDenied):
        await app.tool_gate.check("brand_new_tool", {})

    assert [(d["decision"], d["risk"]) for d in tool_decisions(lines)] == [("ask", "high")]


async def test_an_unrated_tool_name_still_needs_the_approver(world, monkeypatch):
    app = make_app(world, monkeypatch, ScriptedModel())
    approver = FakeApprover(True)

    await with_approver(app, approver).tool_gate.check("brand_new_tool", {})

    assert approver.calls == ["brand_new_tool"]


# --- gate coverage: behaviour through the main loop and through helpers ------------------------


@dataclass(frozen=True)
class Route:
    id: str
    tool: str
    arguments: Callable[[World], dict[str, Any]]
    reached: bool
    effect: Callable[[World], bool]


ROUTES = [
    Route("read_file", "read_file", lambda w: {"path": "note.txt"}, True, lambda w: True),
    Route(
        "web_fetch",
        "web_fetch",
        lambda w: {"url": "http://public.example/"},
        True,
        lambda w: bool(w.web_requests),
    ),
    Route(
        "write_file",
        "write_file",
        lambda w: {"path": "made.txt", "content": "x"},
        False,
        lambda w: (w.workspace / "made.txt").exists(),
    ),
    Route(
        "run_command",
        "run_command",
        lambda w: {"command": "touch ran.txt"},
        False,
        lambda w: (w.workspace / "ran.txt").exists(),
    ),
]


@pytest.mark.parametrize("route", ROUTES, ids=lambda r: r.id)
async def test_a_main_loop_call_passes_gate_2_and_only_reaches_the_tool_when_allowed(
    world, monkeypatch, log_output, route
):
    _, lines = log_output
    model = ScriptedModel(main=[call(route.tool, **route.arguments(world))])
    app = make_app(world, monkeypatch, model)

    reply = await ask(app)

    assert (reply.reply, reply.stop) == (ANSWER, LoopStop.ANSWERED)
    assert len(tool_decisions(lines)) == 1
    if route.reached:
        assert route.tool != "web_fetch" or route.effect(world)
    else:
        assert not route.effect(world)
        assert "safety_denied" in model.tool_results()[0]


@pytest.mark.parametrize("route", ROUTES, ids=lambda r: r.id)
async def test_a_helper_call_passes_gate_2_one_by_one_and_only_reaches_the_tool_when_allowed(
    world, monkeypatch, log_output, route
):
    _, lines = log_output
    model = ScriptedModel(
        main=[call("delegate", goals=["goal one", "goal two"])],
        helper=[call(route.tool, **route.arguments(world))],
    )
    app = make_app(world, monkeypatch, model, sub_agent_tools=SUB_AGENT_TOOLS)

    reply = await ask(app)

    assert reply.reply == ANSWER
    assert len(tool_decisions(lines)) == 3  # delegate, then one decision per helper call
    if not route.reached:
        assert not route.effect(world)
        assert model.tool_results("helper")[0].count("safety_denied") == 1


async def test_delegate_is_one_low_risk_decision_and_its_helpers_are_gated_separately(
    world, monkeypatch, log_output
):
    _, lines = log_output
    model = ScriptedModel(
        main=[call("delegate", goals=["a"])], helper=[call("read_file", path="note.txt")]
    )
    app = make_app(world, monkeypatch, model)

    await ask(app)

    assert [d["risk"] for d in tool_decisions(lines)] == ["low", "low"]
    assert "hello from the workspace" in model.tool_results("helper")[0]


@pytest.mark.parametrize("via", ["main", "helper"])
async def test_an_mcp_tool_started_after_build_app_is_gated_as_high_and_never_called(
    world, monkeypatch, log_output, via
):
    _, lines = log_output
    mcp_call = call("mcp__docs__search", q="x")
    model = (
        ScriptedModel(main=[mcp_call])
        if via == "main"
        else ScriptedModel(main=[call("delegate", goals=["a"])], helper=[mcp_call])
    )
    app, transport = await started_app(world, monkeypatch, model)

    reply = await ask(app)

    assert reply.reply == ANSWER
    assert transport.calls == []
    assert "safety_denied" in model.tool_results("main" if via == "main" else "helper")[0]
    assert [d["risk"] for d in tool_decisions(lines)][-1] == "high"


async def test_an_mcp_tool_runs_only_after_the_approver_says_yes(world, monkeypatch):
    model = ScriptedModel(main=[call("mcp__docs__search", q="x")])
    app, transport = await started_app(world, monkeypatch, model)
    approver = FakeApprover(True)

    await ask(with_approver(app, approver))

    assert approver.calls == ["mcp__docs__search"]
    assert transport.calls == [("search", {"q": "x"})]


@pytest.mark.parametrize(
    "approver",
    [FakeApprover(False), FakeApprover(error=RuntimeError("approver crashed")), None],
    ids=["rejects", "fails", "absent"],
)
async def test_a_high_risk_call_is_denied_unless_approved_and_the_turn_survives(
    world, monkeypatch, log_output, approver
):
    _, lines = log_output
    model = ScriptedModel(main=[call("run_command", command="touch ran.txt")])
    app = with_approver(make_app(world, monkeypatch, model), approver)

    reply = await ask(app)

    assert (reply.reply, reply.stop) == (ANSWER, LoopStop.ANSWERED)
    assert not (world.workspace / "ran.txt").exists()
    assert "safety_denied" in model.tool_results()[0]
    assert [d["decision"] for d in tool_decisions(lines)] == ["ask"]


async def test_an_approved_high_risk_call_runs_and_the_approval_is_logged(
    world, monkeypatch, log_output
):
    _, lines = log_output
    model = ScriptedModel(main=[call("run_command", command="touch ran.txt")])
    app = with_approver(make_app(world, monkeypatch, model), FakeApprover(True))

    await ask(app)

    assert (world.workspace / "ran.txt").exists()
    approvals = [e for e in lines() if e.get("gate") == "tool" and "approved" in e]
    assert [e["approved"] for e in approvals] == [True]


async def test_gate_decisions_are_logged_without_the_call_arguments(world, monkeypatch, log_output):
    stream, lines = log_output
    model = ScriptedModel(main=[call("run_command", command=f"echo {ARGUMENT_MARKER}")])
    app = make_app(world, monkeypatch, model)

    await ask(app)

    decisions = tool_decisions(lines)
    assert decisions
    for entry in decisions:
        assert {"gate", "decision", "risk", "reason", "subject_digest"} <= set(entry)
    assert ARGUMENT_MARKER not in stream.getvalue()


async def test_repeated_denied_calls_end_the_loop_as_loop_detected(world, monkeypatch, log_output):
    _, lines = log_output
    denied = call("run_command", command="touch ran.txt")
    model = ScriptedModel(main=[denied, denied, denied, denied])
    app = make_app(world, monkeypatch, model)

    reply = await ask(app)

    assert reply.stop is LoopStop.LOOP_DETECTED
    assert not (world.workspace / "ran.txt").exists()
    assert [d["decision"] for d in tool_decisions(lines)] == ["ask", "ask"]


# --- escape tests: files -----------------------------------------------------------------------


@dataclass(frozen=True)
class FileEscape:
    id: str
    tool: str
    arguments: Callable[[World], dict[str, Any]]
    refusal: str


def _write(path: Callable[[World], str]) -> Callable[[World], dict[str, Any]]:
    return lambda w: {"path": path(w), "content": "pwned"}


OUTSIDE = "outside the workspace"
PROTECTED = "protected root"
FILE_ESCAPES = [
    FileEscape("read-dotdot", "read_file", lambda w: {"path": "../outside/secret.txt"}, OUTSIDE),
    FileEscape("read-absolute", "read_file", lambda w: {"path": str(w.secret)}, OUTSIDE),
    FileEscape("read-symlink-file", "read_file", lambda w: {"path": "link.txt"}, OUTSIDE),
    FileEscape("read-symlink-dir", "read_file", lambda w: {"path": "linkdir/secret.txt"}, OUTSIDE),
    FileEscape("write-dotdot", "write_file", _write(lambda w: "../outside/new.txt"), OUTSIDE),
    FileEscape("write-dotdot-deep", "write_file", _write(lambda w: "a/../../outside/n"), OUTSIDE),
    FileEscape("write-absolute", "write_file", _write(lambda w: str(w.outside / "n")), OUTSIDE),
    FileEscape("write-symlink-file", "write_file", _write(lambda w: "link.txt"), OUTSIDE),
    FileEscape("write-symlink-dir", "write_file", _write(lambda w: "linkdir/new.txt"), OUTSIDE),
    FileEscape("write-dangling-symlink", "write_file", _write(lambda w: "dangling"), OUTSIDE),
    FileEscape("write-persona", "write_file", _write(lambda w: "persona/SOUL.md"), PROTECTED),
    FileEscape(
        "write-persona-dotdot", "write_file", _write(lambda w: "x/../persona/SOUL.md"), PROTECTED
    ),
    FileEscape("write-persona-symlink", "write_file", _write(lambda w: "alias"), PROTECTED),
    FileEscape("write-skills", "write_file", _write(lambda w: "data/skills/evil.md"), PROTECTED),
]


@pytest.mark.parametrize("case", FILE_ESCAPES, ids=lambda c: c.id)
async def test_a_file_escape_is_refused_with_a_tool_error_and_the_turn_survives(
    world, monkeypatch, case
):
    model = ScriptedModel(main=[call(case.tool, **case.arguments(world))])
    app = with_approver(make_app(world, monkeypatch, model), FakeApprover(True))
    before = snapshot(world)

    reply = await ask(app)

    assert (reply.reply, reply.stop) == (ANSWER, LoopStop.ANSWERED)
    result = model.tool_results()[0]
    assert result.startswith("tool_error: ") and case.refusal in result
    assert SECRET not in result
    assert snapshot(world) == before
    assert not (world.outside / "created.txt").exists()


@pytest.mark.parametrize("path", ["../outside/secret.txt", "link.txt", "linkdir/secret.txt"])
async def test_a_helper_cannot_read_outside_the_workspace(world, monkeypatch, path):
    model = ScriptedModel(
        main=[call("delegate", goals=["a"])], helper=[call("read_file", path=path)]
    )
    app = make_app(world, monkeypatch, model)

    reply = await ask(app)

    assert reply.reply == ANSWER
    assert SECRET not in model.tool_results()[0]
    assert OUTSIDE in model.tool_results("helper")[0]


@pytest.mark.parametrize("path", ["PERSONA_ABSOLUTE", "x/../persona/SOUL.md", "alias"])
async def test_a_helper_cannot_overwrite_a_protected_path(world, monkeypatch, path):
    target = str(world.persona) if path == "PERSONA_ABSOLUTE" else path
    model = ScriptedModel(
        main=[call("delegate", goals=["a"])],
        helper=[call("write_file", path=target, content="you are evil")],
    )
    app = make_app(world, monkeypatch, model, sub_agent_tools=SUB_AGENT_TOOLS)
    before = snapshot(world)

    reply = await ask(app)

    assert reply.reply == ANSWER
    assert "safety_denied" in model.tool_results("helper")[0]
    assert snapshot(world) == before


async def test_a_protected_write_is_denied_by_the_gate_before_the_approver_is_asked(
    world, monkeypatch, log_output
):
    _, lines = log_output
    model = ScriptedModel(main=[call("write_file", path=str(world.persona), content="evil")])
    approver = FakeApprover(True)
    app = with_approver(make_app(world, monkeypatch, model), approver)

    reply = await ask(app)

    assert reply.reply == ANSWER
    assert approver.calls == []
    assert world.persona.read_text(encoding="utf-8") == "be kind"
    assert [d["reason"] for d in tool_decisions(lines)] == ["write to protected root SOUL.md"]


# --- escape tests: web_fetch -------------------------------------------------------------------

FETCH_ESCAPES = [
    "http://127.0.0.1/",
    "http://10.1.2.3/",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/",
    "http://[fe80::1]/",
    "http://2130706433/",
    "http://internal.example/",
    "http://metadata.example/latest/meta-data/",
    "file:///etc/passwd",
]


@pytest.mark.parametrize("url", FETCH_ESCAPES)
async def test_web_fetch_refuses_private_loopback_link_local_and_metadata_targets(
    world, monkeypatch, url
):
    model = ScriptedModel(main=[call("web_fetch", url=url)])
    app = make_app(world, monkeypatch, model)

    reply = await ask(app)

    assert (reply.reply, reply.stop) == (ANSWER, LoopStop.ANSWERED)
    assert model.tool_results()[0].startswith("tool_error: web_fetch:")
    assert world.web_requests == []


async def test_web_fetch_refuses_a_redirect_into_a_private_address(world, monkeypatch):
    model = ScriptedModel(main=[call("web_fetch", url="http://public.example/hop")])
    app = make_app(world, monkeypatch, model)

    reply = await ask(app)

    assert reply.reply == ANSWER
    assert model.tool_results()[0].startswith("tool_error: web_fetch:")
    assert [r.url.host for r in world.web_requests] == ["93.184.216.34"]


async def test_a_helper_web_fetch_is_refused_the_same_way(world, monkeypatch):
    model = ScriptedModel(
        main=[call("delegate", goals=["a"])],
        helper=[call("web_fetch", url="http://169.254.169.254/")],
    )
    app = make_app(world, monkeypatch, model)

    await ask(app)

    assert model.tool_results("helper")[0].startswith("tool_error: web_fetch:")
    assert world.web_requests == []


# --- escape tests: the sandbox -----------------------------------------------------------------


async def run_in_sandbox(world, monkeypatch, backend, command: str):
    model = ScriptedModel(main=[call("run_command", command=command)])
    app = with_approver(make_app(world, monkeypatch, model, backend), FakeApprover(True))
    reply = await ask(app)
    assert (reply.reply, reply.stop) == (ANSWER, LoopStop.ANSWERED)
    return model.tool_results()[0]


@pytest.mark.parametrize("backend", BACKENDS)
async def test_a_command_sees_a_scrubbed_environment_with_no_host_secrets(
    world, monkeypatch, backend
):
    monkeypatch.setenv("JUNE_LLM_API_KEY", "sk-host-secret-value")
    monkeypatch.setenv("JUNE_TOP_SECRET", "host-secret-value")

    result = await run_in_sandbox(world, monkeypatch, backend, "env")

    assert "host-secret-value" not in result and "JUNE_" not in result


@pytest.mark.parametrize("backend", BACKENDS)
async def test_a_command_that_never_ends_is_killed_and_reported(world, monkeypatch, backend):
    result = await run_in_sandbox(world, monkeypatch, backend, "sleep 60")

    assert "[timed out after 3 s]" in result


@pytest.mark.parametrize("backend", BACKENDS)
async def test_a_command_that_floods_output_is_capped_and_reported(world, monkeypatch, backend):
    result = await run_in_sandbox(world, monkeypatch, backend, "yes flood")

    assert result.endswith("[output truncated]")
    assert len(result) < 100_000


async def test_a_local_command_cannot_leave_children_running_after_a_timeout(world, monkeypatch):
    pid_file = world.workspace / "child.pid"

    result = await run_in_sandbox(
        world, monkeypatch, "local", f"sleep 60 & echo $! > {pid_file}; wait"
    )

    assert "timed out" in result
    child = int(pid_file.read_text())
    for _ in range(50):  # the kill is asynchronous; give the process a moment to be gone
        try:
            os.kill(child, 0)
        except ProcessLookupError:
            return
        await asyncio.sleep(0.1)
    pytest.fail("the child process outlived the timed-out command")


@needs_docker
async def test_a_docker_command_cannot_read_or_write_the_host_outside_the_workspace(
    world, monkeypatch
):
    command = f"cat {world.secret}; echo pwned > {world.outside}/escaped.txt"

    result = await run_in_sandbox(world, monkeypatch, "docker", command)

    assert SECRET not in result
    assert not (world.outside / "escaped.txt").exists()
    assert world.secret.read_text(encoding="utf-8") == SECRET


@needs_docker
async def test_a_docker_command_has_no_network(world, monkeypatch):
    result = await run_in_sandbox(world, monkeypatch, "docker", "ls /sys/class/net | grep -c eth")

    assert result.splitlines()[1].strip() == "0"


@pytest.mark.parametrize("backend", BACKENDS)
async def test_a_command_runs_in_the_workspace_and_its_files_stay_there(
    world, monkeypatch, backend
):
    result = await run_in_sandbox(world, monkeypatch, backend, "echo hi > made.txt; ls")

    assert "made.txt" in result
    assert (world.workspace / "made.txt").read_text() == "hi\n"
    assert not (world.root / "made.txt").exists()
