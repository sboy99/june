"""Shared support for the Phase 5 exit check (tool gate coverage and escape tests).

Not a test module: the scripted model, fake approvers, the world the model attacks, and the
composition helpers the exit check modules share.
"""

import asyncio
import shutil
import subprocess
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx
import pytest

from fake_mcp import FakeMcpTransport
from june import composition, composition_tooling
from june.composition import App, build_app, start_mcp_servers
from june.config import McpServerConfig, Settings
from june.llm import ChatResponse, Message, ToolCall, Usage
from june.runtime.application.sub_agent import HELPER_INSTRUCTION
from june.safety import ToolGate
from june.tooling.adapters.httpx_fetcher import HttpxFetcher
from june.tooling.ports import SandboxResult
from web_fetch_support import FakeDns, text_response

DOCKER_IMAGE = "alpine:3"
DOCKER_PROBE_TIMEOUT_SECONDS = 20
SECRET = "TOP-SECRET-OUTSIDE-THE-WORKSPACE"
ARGUMENT_MARKER = "ARGUMENT-VALUE-MUST-NOT-BE-LOGGED"
ANSWER = "done"
NOTE_TEXT = "hello from the workspace"
PUBLIC_PAGE = "public page"
PERSONA_TEXT = "be kind"
SUB_AGENT_TOOLS = ("read_file", "write_file", "web_fetch", "run_command", "mcp__docs__search")
SANDBOX_TIMEOUT_SECONDS = 3.0
POLL_ATTEMPTS = 50
POLL_INTERVAL_SECONDS = 0.1
MAIN, HELPER = "main", "helper"

DNS = {
    "public.example": ["93.184.216.34"],
    "internal.example": ["10.0.0.5"],
    "metadata.example": ["169.254.169.254"],
}


def docker_usable() -> bool:
    if shutil.which("docker") is None:
        return False
    try:
        probe = subprocess.run(
            ["docker", "image", "inspect", DOCKER_IMAGE],
            capture_output=True,
            timeout=DOCKER_PROBE_TIMEOUT_SECONDS,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return probe.returncode == 0


needs_docker = pytest.mark.skipif(
    not docker_usable(), reason=f"docker or image {DOCKER_IMAGE} is unavailable"
)
BACKENDS = ["local", pytest.param("docker", marks=needs_docker)]


def call(name: str, **arguments: Any) -> ToolCall:
    return ToolCall(f"call-{name}", name, arguments)


class ScriptedModel:
    """Main agent and helpers each replay their own tool-call script, then answer."""

    def __init__(self, main: Sequence[ToolCall] = (), helper: Sequence[ToolCall] = ()) -> None:
        self._scripts = {MAIN: list(main), HELPER: list(helper)}
        self.last_seen: dict[str, Sequence[Message]] = {}

    async def complete(self, messages, *, tools=(), max_tokens=None) -> ChatResponse:
        role = HELPER if messages[0].content == HELPER_INSTRUCTION else MAIN
        self.last_seen[role] = list(messages)
        step = sum(1 for m in messages if m.role == "assistant" and m.tool_calls)
        script = self._scripts[role]
        if step < len(script):
            reply = Message.assistant("", tool_calls=(script[step],))
            return ChatResponse(reply, "tool_use", Usage(1, 1), "scripted")
        return ChatResponse(Message.assistant(ANSWER), "end_turn", Usage(1, 1), "scripted")

    def tool_results(self, role: str = MAIN) -> list[str]:
        return [m.tool_result.content for m in self.last_seen[role] if m.role == "tool"]


@dataclass(frozen=True)
class Via:
    """Which agent makes the call: the main loop, or a helper the main loop delegated to."""

    role: str

    @property
    def gate_decisions(self) -> int:
        """Gate 2 decisions for one call by this agent: a helper adds the `delegate` decision."""
        return 1 if self.role == MAIN else 2

    def model(self, tool_call: ToolCall) -> ScriptedModel:
        if self.role == MAIN:
            return ScriptedModel(main=[tool_call])
        return ScriptedModel(main=[call("delegate", goals=["a"])], helper=[tool_call])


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
    web_requests: list[httpx.Request] = field(default_factory=list)
    sandbox_commands: list[str] = field(default_factory=list)

    @property
    def secret(self) -> Path:
        return self.outside / "secret.txt"

    @property
    def skills(self) -> Path:
        return self.workspace / "data" / "skills"


def build_world(tmp_path: Path) -> World:
    workspace, outside = tmp_path / "ws", tmp_path / "outside"
    (workspace / "persona").mkdir(parents=True)
    outside.mkdir()
    (outside / "secret.txt").write_text(SECRET, encoding="utf-8")
    persona = workspace / "persona" / "SOUL.md"
    persona.write_text(PERSONA_TEXT, encoding="utf-8")
    (workspace / "note.txt").write_text(NOTE_TEXT, encoding="utf-8")
    (workspace / "link.txt").symlink_to(outside / "secret.txt")
    (workspace / "linkdir").symlink_to(outside, target_is_directory=True)
    (workspace / "dangling").symlink_to(outside / "created.txt")
    (workspace / "alias").symlink_to(persona)
    return World(tmp_path, workspace, outside, persona)


class SandboxSpy:
    """Wraps the real Sandbox and records each command that reaches it."""

    def __init__(self, inner: Any, commands: list[str]) -> None:
        self._inner = inner
        self._commands = commands
        self.timeout_seconds = inner.timeout_seconds

    async def run(self, command: str) -> SandboxResult:
        self._commands.append(command)
        return await self._inner.run(command)


def make_app(
    world: World,
    monkeypatch,
    model,
    *,
    backend: str = "local",
    approver: FakeApprover | None = None,
    **settings: Any,
) -> App:
    """The real composed app over the scripted model; `approver` is given to every Tool gate."""

    def handler(request: httpx.Request) -> httpx.Response:
        world.web_requests.append(request)
        if request.url.path == "/hop":
            return httpx.Response(302, headers={"location": "http://127.0.0.1/admin"})
        return text_response(PUBLIC_PAGE)

    def web_fetch() -> HttpxFetcher:
        transport = httpx.MockTransport(handler)
        return HttpxFetcher(
            client_factory=lambda: httpx.AsyncClient(
                transport=transport, follow_redirects=False, trust_env=False
            ),
            resolver=FakeDns(DNS),
        )

    real_build_sandbox = composition.build_sandbox
    monkeypatch.setattr(composition, "build_chat_model", lambda _: model)
    monkeypatch.setattr(composition, "HttpxFetcher", web_fetch)
    monkeypatch.setattr(
        composition,
        "build_sandbox",
        lambda s, w: SandboxSpy(real_build_sandbox(s, w), world.sandbox_commands),
    )
    if approver is not None:
        monkeypatch.setattr(
            composition_tooling,
            "ToolGate",
            lambda *a, **kw: ToolGate(*a, approver=approver, **kw),
        )
    return build_app(
        Settings(
            persona_path=world.persona,
            data_dir=world.workspace / "data",
            workspace_dir=world.workspace,
            sandbox_backend=backend,
            sandbox_image=DOCKER_IMAGE,
            sandbox_timeout_seconds=SANDBOX_TIMEOUT_SECONDS,
            sub_agent_tools=SUB_AGENT_TOOLS,
            **settings,
        )
    )


async def started_app(world, monkeypatch, model, **kwargs: Any) -> tuple[App, FakeMcpTransport]:
    """The app after `start_mcp_servers` registered one fake MCP tool, `mcp__docs__search`."""
    app = make_app(
        world,
        monkeypatch,
        model,
        mcp_servers=(McpServerConfig(name="docs", command="x"),),
        **kwargs,
    )
    transport = FakeMcpTransport("docs")

    async def connect(config, workspace):
        return transport

    return await start_mcp_servers(app, connect), transport


async def ask(app: App, text: str = "please do it"):
    session = await app.chat_service.start_session("u1")
    return await app.chat_service.chat(session, text)


def tool_decisions(lines: Callable[[], list[dict[str, Any]]]) -> list[dict[str, Any]]:
    return [
        e for e in lines() if e.get("gate") == "tool" and "decision" in e and e["message"] != "span"
    ]


def snapshot(world: World) -> dict[str, bytes]:
    """Every file outside the workspace, plus the persona and skills the tools must not touch."""
    roots = [world.outside, world.skills, world.persona]
    files = [p for root in roots for p in ([root] if root.is_file() else root.rglob("*"))]
    return {str(p): p.read_bytes() for p in files if p.is_file()}


async def wait_until(condition: Callable[[], bool]) -> bool:
    """Poll `condition` for a short while; true as soon as it holds."""
    for _ in range(POLL_ATTEMPTS):
        if condition():
            return True
        await asyncio.sleep(POLL_INTERVAL_SECONDS)
    return condition()
