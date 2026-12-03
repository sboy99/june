"""Composition root: the only place where the application is wired together."""

import asyncio
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass, replace
from pathlib import Path

from june.config import McpServerConfig, Settings
from june.conversation import SessionStore
from june.conversation.adapters.sqlite import SqliteSessionStore
from june.llm import ChatModel
from june.llm.adapters.mock import MockChatModel
from june.llm.adapters.openai_compatible import OpenAICompatibleChatModel
from june.memory import (
    Consolidate,
    Embedder,
    Forget,
    GuardedSkillStore,
    Recall,
    RememberConversation,
    RememberEpisode,
    RememberFact,
    SkillStore,
    VectorIndex,
)
from june.memory.adapters.extractive_summarizer import ExtractiveSummarizer
from june.memory.adapters.file_skill_store import FileSkillStore
from june.memory.adapters.hashing_embedder import HashingEmbedder
from june.memory.adapters.openai_embedder import OpenAICompatibleEmbedder
from june.memory.adapters.sqlite_index import SqliteVectorIndex
from june.observability import get_logger
from june.runtime import (
    AgentLoop,
    ChatService,
    Compactor,
    ContextBuilder,
    GatedToolRunner,
    SessionCloser,
    ToolRunner,
)
from june.safety import (
    EndLoopGate,
    InputGate,
    MemoryWriteGate,
    ProtectedPaths,
    ToolGate,
    injection_classifier,
    memory_write_classifier,
)
from june.shared import AgentError, ConfigError, PersonaNotFound, SystemClock, UuidGenerator
from june.tool_runner import RegistryToolRunner
from june.tooling import McpTransport, Sandbox, Tool, ToolRegistry
from june.tooling.adapters.docker_sandbox import DockerSandbox
from june.tooling.adapters.files import ReadFileTool, WriteFileTool
from june.tooling.adapters.local_sandbox import LocalSandbox
from june.tooling.adapters.mcp_stdio import STARTUP_TIMEOUT_SECONDS, connect_stdio
from june.tooling.adapters.mcp_tool import build_mcp_tools
from june.tooling.adapters.run_command import RunCommandTool
from june.tooling.adapters.web_fetch import WebFetchTool

_log = get_logger(__name__)
MEMORY_DB_FILE = "memory.db"
SKILLS_DIR = "skills"
SESSIONS_DB_FILE = "sessions.db"
WRITE_TOOLS = frozenset({"write_file", "manage_skill"})
SKILL_TOOLS = frozenset({"manage_skill"})


@dataclass(frozen=True)
class App:
    """The wired application."""

    settings: Settings
    soul: str
    chat_model: ChatModel
    embedder: Embedder
    vector_index: VectorIndex
    skill_store: SkillStore
    remember_fact: RememberFact
    remember_episode: RememberEpisode
    recall: Recall
    forget: Forget
    session_store: SessionStore
    context_builder: ContextBuilder
    agent_loop: AgentLoop
    session_closer: SessionCloser
    chat_service: ChatService
    tool_gate: ToolGate
    tool_registry: ToolRegistry
    tool_runner: ToolRunner
    protected: ProtectedPaths
    mcp_transports: tuple[McpTransport, ...] = ()


def load_persona(settings: Settings) -> str:
    """Read the persona text from the configured path."""
    path = settings.persona_path
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise PersonaNotFound(f"persona file not found or unreadable: {path}") from exc
    if not text.strip():
        raise PersonaNotFound(f"persona file is empty: {path}")
    return text


def build_chat_model(settings: Settings) -> ChatModel:
    """Build the chat model selected by `llm_provider`."""
    if settings.llm_provider == "mock":
        return MockChatModel(model=settings.llm_model)
    if settings.llm_api_key is None:
        raise ConfigError("invalid configuration: JUNE_LLM_API_KEY is required")
    return OpenAICompatibleChatModel(
        model=settings.llm_model,
        api_key=settings.llm_api_key.get_secret_value(),
        base_url=settings.llm_base_url,
        timeout_seconds=settings.llm_timeout_seconds,
        max_retries=settings.llm_max_retries,
    )


def build_embedder(settings: Settings) -> Embedder:
    """Build the embedder selected by `embedder_provider`."""
    if settings.embedder_provider == "hashing":
        return HashingEmbedder(settings.embedder_dimensions)
    api_key = settings.effective_embedder_api_key
    if api_key is None:
        raise ConfigError("invalid configuration: JUNE_EMBEDDER_API_KEY is required")
    return OpenAICompatibleEmbedder(
        model=settings.embedder_model,
        api_key=api_key.get_secret_value(),
        dimensions=settings.embedder_dimensions,
        base_url=settings.effective_embedder_base_url,
        timeout_seconds=settings.llm_timeout_seconds,
        max_retries=settings.llm_max_retries,
    )


def build_file_tools(
    workspace: Path, base_dir: Path, protected_roots: Sequence[Path]
) -> list[Tool]:
    """Create the Workspace and build the confined file tools over it."""
    try:
        workspace.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise ConfigError(f"workspace directory is not usable: {workspace}") from exc
    absolute_roots = tuple(base_dir / root for root in protected_roots)
    return [ReadFileTool(workspace), WriteFileTool(workspace, absolute_roots)]


def build_sandbox(settings: Settings, workspace: Path) -> Sandbox:
    """Build the sandbox selected by `sandbox_backend`; nothing is started or checked here."""
    if settings.sandbox_backend == "local":
        return LocalSandbox(workspace, timeout_seconds=settings.sandbox_timeout_seconds)
    return DockerSandbox(
        workspace,
        image=settings.sandbox_image,
        timeout_seconds=settings.sandbox_timeout_seconds,
    )


def build_app(settings: Settings) -> App:
    """Build the application from explicit settings; each part is built once and shared."""
    soul = load_persona(settings)
    try:
        settings.data_dir.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise ConfigError(f"data directory is not usable: {settings.data_dir}") from exc
    chat_model = build_chat_model(settings)
    embedder = build_embedder(settings)
    index = SqliteVectorIndex(settings.data_dir / MEMORY_DB_FILE)
    clock, ids = SystemClock(), UuidGenerator()
    base_dir = Path.cwd()
    protected_roots = (settings.persona_path, settings.data_dir / SKILLS_DIR)
    protected = ProtectedPaths(base_dir, protected_roots)
    memory_gate = MemoryWriteGate(memory_write_classifier(protected))
    remember_fact = RememberFact(index, embedder, clock, ids, guard=memory_gate)
    remember_episode = RememberEpisode(index, embedder, clock, ids, guard=memory_gate)
    recall = Recall(index, embedder, clock)
    summarizer = ExtractiveSummarizer()
    skill_store = GuardedSkillStore(FileSkillStore(settings.data_dir / SKILLS_DIR), memory_gate)
    session_store = SqliteSessionStore(settings.data_dir / SESSIONS_DB_FILE)
    context_builder = ContextBuilder(soul)
    agent_loop = AgentLoop(chat_model, compactor=Compactor())
    closer = SessionCloser(
        RememberConversation(summarizer, remember_episode),
        Consolidate(index, summarizer, remember_fact),
    )
    chat_service = ChatService(
        sessions=session_store,
        context_builder=context_builder,
        agent_loop=agent_loop,
        recall=recall,
        index=index,
        skills=skill_store,
        clock=clock,
        ids=ids,
        closer=closer,
        input_guard=InputGate(injection_classifier()),
        reply_guard=EndLoopGate(),
    )
    file_tools = build_file_tools(settings.workspace_dir, base_dir, protected_roots)
    sandbox = build_sandbox(settings, settings.workspace_dir)
    run_command = RunCommandTool(sandbox)
    tool_registry = ToolRegistry([*file_tools, WebFetchTool(), run_command])
    tool_gate, tool_runner = wire_tool_runner(tool_registry, protected)
    return App(
        settings=settings,
        soul=soul,
        chat_model=chat_model,
        embedder=embedder,
        vector_index=index,
        skill_store=skill_store,
        remember_fact=remember_fact,
        remember_episode=remember_episode,
        recall=recall,
        forget=Forget(index),
        session_store=session_store,
        context_builder=context_builder,
        agent_loop=agent_loop,
        session_closer=closer,
        chat_service=chat_service,
        tool_gate=tool_gate,
        tool_registry=tool_registry,
        tool_runner=tool_runner,
        protected=protected,
    )


def wire_tool_runner(
    registry: ToolRegistry, protected: ProtectedPaths
) -> tuple[ToolGate, ToolRunner]:
    """The Tool gate rating the registry's tools, and the gated runner over the registry."""
    gate = ToolGate(
        registry.risks,
        protected=protected,
        write_tools=WRITE_TOOLS,
        skill_tools=SKILL_TOOLS,
    )
    return gate, GatedToolRunner(RegistryToolRunner(registry), gate)


McpConnector = Callable[[McpServerConfig, Path], Awaitable[McpTransport]]


async def connect_mcp_server(config: McpServerConfig, workspace: Path) -> McpTransport:
    """Start one configured server over stdio and complete the handshake."""
    return await connect_stdio(
        name=config.name,
        command=config.command,
        args=config.args,
        env=config.env,
        workspace=workspace,
    )


async def _start_server(
    config: McpServerConfig, workspace: Path, connector: McpConnector
) -> tuple[McpTransport, list[Tool]] | None:
    """Connect and list one server's tools; a failure is logged and the server skipped."""
    try:
        transport = await connector(config, workspace)
    except AgentError as exc:
        _log.warning("mcp server %s skipped: %s", config.name, exc)
        return None
    try:
        async with asyncio.timeout(STARTUP_TIMEOUT_SECONDS):
            tools = await build_mcp_tools(transport)
    except (AgentError, TimeoutError) as exc:
        _log.warning("mcp server %s skipped: listing tools failed (%s)", config.name, exc)
        await transport.close()
        return None
    except BaseException:
        await transport.close()
        raise
    return transport, list(tools)


async def start_mcp_servers(app: App, connector: McpConnector = connect_mcp_server) -> App:
    """Connect the configured MCP servers and return the app with their tools registered.

    Called by the interface entry point before the first turn; `build_app` starts nothing. A server
    that fails to start or list its tools is logged and skipped. A tool name collision raises
    `ConfigError` after closing every server.
    """
    workspace = app.settings.workspace_dir
    started = [
        s
        for config in app.settings.mcp_servers
        if (s := await _start_server(config, workspace, connector)) is not None
    ]
    if not started:
        return app
    transports = tuple(transport for transport, _ in started)
    try:
        registry = app.tool_registry.with_tools(tool for _, tools in started for tool in tools)
    except ValueError as exc:
        await asyncio.gather(*(t.close() for t in transports))
        raise ConfigError(f"invalid configuration: {exc}") from exc
    gate, runner = wire_tool_runner(registry, app.protected)
    return replace(
        app,
        tool_registry=registry,
        tool_gate=gate,
        tool_runner=runner,
        mcp_transports=(*app.mcp_transports, *transports),
    )


async def stop_mcp_servers(app: App) -> None:
    """Close every MCP server transport the app started."""
    transports = app.mcp_transports
    outcomes = await asyncio.gather(*(t.close() for t in transports), return_exceptions=True)
    for transport, outcome in zip(transports, outcomes, strict=True):
        if isinstance(outcome, BaseException):
            _log.warning(
                "mcp server %s: close failed (%s)", transport.server_name, type(outcome).__name__
            )
