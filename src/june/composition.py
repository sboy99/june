"""Composition root: the only place where the application is wired together."""

import asyncio
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass, replace
from pathlib import Path

from june.config import RUN_TIMEOUT_MARGIN_SECONDS, McpServerConfig, Settings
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
    AllowlistToolRunner,
    Budget,
    ChatService,
    Compactor,
    ContextBuilder,
    GatedToolRunner,
    SessionCloser,
    SubAgentLoopRunner,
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
from june.scheduling import JobRunner, JobStore, RunStore
from june.scheduling.adapters.sqlite import SqliteJobStore
from june.scheduling.adapters.sqlite_runs import SqliteRunStore
from june.shared import (
    AgentError,
    Clock,
    ConfigError,
    IdGenerator,
    PersonaNotFound,
    SystemClock,
    UuidGenerator,
)
from june.tool_runner import RegistryToolRunner
from june.tooling import McpTransport, Sandbox, Tool, ToolRegistry
from june.tooling.adapters.docker_sandbox import DockerSandbox
from june.tooling.adapters.files import ReadFileTool, WriteFileTool
from june.tooling.adapters.local_sandbox import LocalSandbox
from june.tooling.adapters.mcp_stdio import STARTUP_TIMEOUT_SECONDS, connect_stdio
from june.tooling.adapters.mcp_tool import MCP_TOOL_PREFIX, build_mcp_tools
from june.tooling.adapters.run_command import RunCommandTool
from june.tooling.adapters.web_fetch import WebFetchTool
from june.tooling.delegate import DelegateTool

_log = get_logger(__name__)
MEMORY_DB_FILE = "memory.db"
SKILLS_DIR = "skills"
SESSIONS_DB_FILE = "sessions.db"
JOBS_DB_FILE = "jobs.db"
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
    job_store: JobStore
    run_store: RunStore
    job_runner: JobRunner
    context_builder: ContextBuilder
    agent_loop: AgentLoop
    session_closer: SessionCloser
    chat_service: ChatService
    tool_gate: ToolGate
    tool_registry: ToolRegistry
    tool_runner: ToolRunner
    protected: ProtectedPaths
    base_tool_registry: ToolRegistry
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


@dataclass(frozen=True)
class ToolWiring:
    """The tool parts that must be rebuilt together: registry, its gate, runner and main loop."""

    registry: ToolRegistry
    gate: ToolGate
    runner: ToolRunner
    agent_loop: AgentLoop


def _ensure_data_dir(settings: Settings) -> None:
    try:
        settings.data_dir.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise ConfigError(f"data directory is not usable: {settings.data_dir}") from exc


@dataclass(frozen=True)
class MemoryParts:
    """The memory and conversation stores and use cases that `build_app` shares."""

    index: VectorIndex
    skill_store: SkillStore
    session_store: SessionStore
    remember_fact: RememberFact
    remember_episode: RememberEpisode
    recall: Recall
    closer: SessionCloser
    consolidate: Consolidate


def _build_memory(
    settings: Settings, embedder: Embedder, clock: Clock, ids: IdGenerator, guard: MemoryWriteGate
) -> MemoryParts:
    index = SqliteVectorIndex(settings.data_dir / MEMORY_DB_FILE)
    remember_fact = RememberFact(index, embedder, clock, ids, guard=guard)
    remember_episode = RememberEpisode(index, embedder, clock, ids, guard=guard)
    summarizer = ExtractiveSummarizer()
    consolidate = Consolidate(index, summarizer, remember_fact)
    closer = SessionCloser(RememberConversation(summarizer, remember_episode), consolidate)
    return MemoryParts(
        index=index,
        skill_store=GuardedSkillStore(FileSkillStore(settings.data_dir / SKILLS_DIR), guard),
        session_store=SqliteSessionStore(settings.data_dir / SESSIONS_DB_FILE),
        remember_fact=remember_fact,
        remember_episode=remember_episode,
        recall=Recall(index, embedder, clock),
        closer=closer,
        consolidate=consolidate,
    )


def _build_chat_service(
    memory: MemoryParts,
    context_builder: ContextBuilder,
    agent_loop: AgentLoop,
    clock: Clock,
    ids: IdGenerator,
) -> ChatService:
    return ChatService(
        sessions=memory.session_store,
        context_builder=context_builder,
        agent_loop=agent_loop,
        recall=memory.recall,
        index=memory.index,
        skills=memory.skill_store,
        clock=clock,
        ids=ids,
        closer=memory.closer,
        input_guard=InputGate(injection_classifier()),
        reply_guard=EndLoopGate(),
    )


def build_base_registry(
    settings: Settings, base_dir: Path, protected_roots: Sequence[Path]
) -> ToolRegistry:
    """The built-in tools; `delegate` and MCP tools are added later."""
    file_tools = build_file_tools(settings.workspace_dir, base_dir, protected_roots)
    sandbox = build_sandbox(settings, settings.workspace_dir)
    return ToolRegistry([*file_tools, WebFetchTool(), RunCommandTool(sandbox)])


def scheduled_chat(
    chat_service: ChatService, chat_model: ChatModel, tools: ToolRunner, settings: Settings
) -> ChatService:
    """The Chat service running its turns on a loop under the scheduled Budget."""
    return chat_service.with_agent_loop(
        build_agent_loop(chat_model, tools, settings.scheduled_budget)
    )


def build_job_runner(
    *,
    chat_service: ChatService,
    chat_model: ChatModel,
    tools: ToolRunner,
    memory: MemoryParts,
    job_store: JobStore,
    run_store: RunStore,
    settings: Settings,
    clock: Clock,
    ids: IdGenerator,
) -> JobRunner:
    """The Job runner, chatting through the Chat service with a loop under the scheduled Budget."""
    max_seconds = settings.scheduled_budget.max_seconds or settings.scheduled_timeout_seconds
    return JobRunner(
        chat=scheduled_chat(chat_service, chat_model, tools, settings),
        consolidation=memory.consolidate,
        sessions=memory.session_store,
        jobs=job_store,
        runs=run_store,
        clock=clock,
        ids=ids,
        max_concurrent=settings.scheduler_max_concurrent,
        poll_seconds=settings.scheduler_poll_seconds,
        shutdown_grace_seconds=settings.scheduler_shutdown_grace_seconds,
        run_timeout_seconds=max_seconds + RUN_TIMEOUT_MARGIN_SECONDS,
    )


def build_app(settings: Settings) -> App:
    """Build the application from explicit settings; each part is built once and shared."""
    soul = load_persona(settings)
    _ensure_data_dir(settings)
    chat_model = build_chat_model(settings)
    clock, ids = SystemClock(), UuidGenerator()
    base_dir = Path.cwd()
    protected_roots = (settings.persona_path, settings.data_dir / SKILLS_DIR)
    protected = ProtectedPaths(base_dir, protected_roots)
    embedder = build_embedder(settings)
    memory_gate = MemoryWriteGate(memory_write_classifier(protected))
    memory = _build_memory(settings, embedder, clock, ids, memory_gate)
    context_builder = ContextBuilder(soul)
    base_registry = build_base_registry(settings, base_dir, protected_roots)
    tooling = wire_tooling(
        base_registry,
        settings=settings,
        chat_model=chat_model,
        protected=protected,
        mcp_pending=bool(settings.mcp_servers),
    )
    job_store = SqliteJobStore(settings.data_dir / JOBS_DB_FILE)
    run_store = SqliteRunStore(settings.data_dir / JOBS_DB_FILE)
    chat_service = _build_chat_service(memory, context_builder, tooling.agent_loop, clock, ids)
    job_runner = build_job_runner(
        chat_service=chat_service,
        chat_model=chat_model,
        tools=tooling.runner,
        memory=memory,
        job_store=job_store,
        run_store=run_store,
        settings=settings,
        clock=clock,
        ids=ids,
    )
    return App(
        settings=settings,
        soul=soul,
        chat_model=chat_model,
        embedder=embedder,
        vector_index=memory.index,
        skill_store=memory.skill_store,
        remember_fact=memory.remember_fact,
        remember_episode=memory.remember_episode,
        recall=memory.recall,
        forget=Forget(memory.index),
        session_store=memory.session_store,
        job_store=job_store,
        run_store=run_store,
        job_runner=job_runner,
        context_builder=context_builder,
        agent_loop=tooling.agent_loop,
        session_closer=memory.closer,
        chat_service=chat_service,
        tool_gate=tooling.gate,
        tool_registry=tooling.registry,
        tool_runner=tooling.runner,
        protected=protected,
        base_tool_registry=base_registry,
    )


def gate_registry(registry: ToolRegistry, protected: ProtectedPaths) -> tuple[ToolGate, ToolRunner]:
    """The Tool gate rating the registry's tools, and the gated runner over the registry."""
    gate = ToolGate(
        registry.risks,
        protected=protected,
        write_tools=WRITE_TOOLS,
        skill_tools=SKILL_TOOLS,
    )
    return gate, GatedToolRunner(RegistryToolRunner(registry), gate)


def build_agent_loop(
    chat_model: ChatModel, tools: ToolRunner, budget: Budget | None = None
) -> AgentLoop:
    """An agent loop able to call every registered tool through the gated runner."""
    return AgentLoop(chat_model, tools, budget=budget, compactor=Compactor())


def with_delegate(
    base_registry: ToolRegistry,
    *,
    settings: Settings,
    chat_model: ChatModel,
    protected: ProtectedPaths,
) -> tuple[ToolRegistry, ToolGate, ToolRunner]:
    """Add `delegate` to `base_registry` and gate the result.

    Sub-agents get the allowlisted tools of a gated runner over `base_registry`, which has no
    `delegate`, so the depth limit is 1 by construction. Both gates rate tools by the same rules.
    """
    _, base_runner = gate_registry(base_registry, protected)
    helper_tools = AllowlistToolRunner(base_runner, settings.sub_agent_tools)
    delegate = DelegateTool(
        SubAgentLoopRunner(chat_model, helper_tools, settings.sub_agent_budget),
        max_goals=settings.sub_agent_max_goals,
        timeout_seconds=settings.sub_agent_timeout_seconds,
    )
    registry = base_registry.with_tools([delegate])
    gate, runner = gate_registry(registry, protected)
    return registry, gate, runner


def wire_tooling(
    base_registry: ToolRegistry,
    *,
    settings: Settings,
    chat_model: ChatModel,
    protected: ProtectedPaths,
    mcp_pending: bool,
) -> ToolWiring:
    """Wire `delegate`, the gate and the main loop over `base_registry`, warning about gaps.

    `mcp_pending` is true while configured MCP servers have not started: their tool names are
    not warned about yet, but every other allowlisted name with no tool is.
    """
    registry, gate, runner = with_delegate(
        base_registry, settings=settings, chat_model=chat_model, protected=protected
    )
    warn_unregistered_sub_agent_tools(settings, registry, skip_mcp=mcp_pending)
    return ToolWiring(registry, gate, runner, build_agent_loop(chat_model, runner))


def warn_unregistered_sub_agent_tools(
    settings: Settings, registry: ToolRegistry, *, skip_mcp: bool = False
) -> None:
    """Warn about allowlisted Sub-agent tool names no registered tool has; they are ignored."""
    known = {definition.name for definition in registry.definitions}
    for name in settings.sub_agent_tools:
        if name in known or (skip_mcp and name.startswith(MCP_TOOL_PREFIX)):
            continue
        _log.warning("sub-agent tool %s is not registered; ignoring it", name)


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
        warn_unregistered_sub_agent_tools(app.settings, app.tool_registry)
        return app
    transports = tuple(transport for transport, _ in started)
    try:
        base_registry = app.base_tool_registry.with_tools(
            tool for _, tools in started for tool in tools
        )
    except ValueError as exc:
        await asyncio.gather(*(t.close() for t in transports))
        raise ConfigError(f"invalid configuration: {exc}") from exc
    tooling = wire_tooling(
        base_registry,
        settings=app.settings,
        chat_model=app.chat_model,
        protected=app.protected,
        mcp_pending=False,
    )
    return replace(
        app,
        tool_registry=tooling.registry,
        base_tool_registry=base_registry,
        tool_gate=tooling.gate,
        tool_runner=tooling.runner,
        agent_loop=tooling.agent_loop,
        chat_service=app.chat_service.with_agent_loop(tooling.agent_loop),
        job_runner=app.job_runner.with_chat(
            scheduled_chat(app.chat_service, app.chat_model, tooling.runner, app.settings)
        ),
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
