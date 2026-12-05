"""Tool wiring for the composition root: the gate, `delegate`, and the main loop."""

from dataclasses import dataclass

from june.config import Settings
from june.llm import ChatModel
from june.llm.adapters.metered import MeteredChatModel
from june.observability import ModelPurpose, get_logger
from june.runtime import (
    AgentLoop,
    AllowlistToolRunner,
    Budget,
    Compactor,
    GatedToolRunner,
    SubAgentLoopRunner,
    ToolRunner,
)
from june.runtime.adapters.registry_tool_runner import RegistryToolRunner
from june.safety import ProtectedPaths, ToolGate
from june.tooling import ToolRegistry
from june.tooling.application.tools.delegate import DelegateTool
from june.tooling.domain.mcp_naming import MCP_TOOL_PREFIX

_log = get_logger(__name__)
WRITE_TOOLS = frozenset({"write_file", "manage_skill"})
SKILL_TOOLS = frozenset({"manage_skill"})


@dataclass(frozen=True)
class ToolWiring:
    """The tool parts that must be rebuilt together: registry, its gate, runner and main loop."""

    registry: ToolRegistry
    gate: ToolGate
    runner: ToolRunner
    agent_loop: AgentLoop


def gate_registry(registry: ToolRegistry, protected: ProtectedPaths) -> tuple[ToolGate, ToolRunner]:
    """The Tool gate rating the registry's tools, and the gated runner over the registry."""
    gate = ToolGate(
        registry.risks,
        protected=protected,
        write_tools=WRITE_TOOLS,
        skill_tools=SKILL_TOOLS,
    )
    return gate, GatedToolRunner(RegistryToolRunner(registry), gate)


def metered(chat_model: ChatModel, settings: Settings, purpose: ModelPurpose) -> ChatModel:
    """`chat_model` recording latency and usage under the configured model name and `purpose`."""
    return MeteredChatModel(chat_model, settings.llm_model, purpose)


def build_agent_loop(
    chat_model: ChatModel,
    tools: ToolRunner,
    settings: Settings,
    budget: Budget | None = None,
) -> AgentLoop:
    """An agent loop able to call every registered tool through the gated runner."""
    return AgentLoop(
        metered(chat_model, settings, "loop"), tools, budget=budget, compactor=Compactor()
    )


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
        SubAgentLoopRunner(
            metered(chat_model, settings, "sub_agent"), helper_tools, settings.sub_agent_budget
        ),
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
    return ToolWiring(registry, gate, runner, build_agent_loop(chat_model, runner, settings))


def warn_unregistered_sub_agent_tools(
    settings: Settings, registry: ToolRegistry, *, skip_mcp: bool = False
) -> None:
    """Warn about allowlisted Sub-agent tool names no registered tool has; they are ignored."""
    known = {definition.name for definition in registry.definitions}
    for name in settings.sub_agent_tools:
        if name in known or (skip_mcp and name.startswith(MCP_TOOL_PREFIX)):
            continue
        _log.warning("sub-agent tool %s is not registered; ignoring it", name)
