"""Phase 5 exit check, part 1: every tool call passes gate 2 and is logged.

The scripted model drives the real composed app through `ChatService`, from the main loop and from
a helper. Offline: no network, no Docker.
"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import pytest

from june.runtime import LoopStop
from june.runtime.domain import DEFAULT_MAX_REPEATED_CALLS
from june.shared.errors import SafetyDenied
from phase5_support import (
    ANSWER,
    ARGUMENT_MARKER,
    NOTE_TEXT,
    PERSONA_TEXT,
    PUBLIC_PAGE,
    FakeApprover,
    ScriptedModel,
    World,
    ask,
    call,
    make_app,
    started_app,
    tool_decisions,
)

pytestmark = pytest.mark.e2e

SPOT_CHECKED_RISKS = {"delegate": "low", "run_command": "high", "mcp__docs__search": "high"}
DENIED_PREFIX = "safety_denied: "
RUN_TOUCH = {"command": "touch ran.txt"}


# --- structure: the registry decides which tools exist, the gate must rate every one ----------


async def test_the_gate_rates_exactly_the_tools_in_the_composed_registry(world, monkeypatch):
    app, _ = await started_app(world, monkeypatch, ScriptedModel())

    registry_risks = dict(app.tool_registry.risks)

    assert set(registry_risks) == set(app.tool_gate._risks)
    assert dict(app.tool_gate._risks) == registry_risks
    assert SPOT_CHECKED_RISKS.items() <= registry_risks.items()


async def test_the_gate_decides_every_registered_tool_by_its_rating_and_logs_each_decision(
    world, monkeypatch, log_output
):
    _, lines = log_output
    app, _ = await started_app(world, monkeypatch, ScriptedModel())
    risks = dict(app.tool_registry.risks)

    outcomes = {}
    for name in risks:
        try:
            await app.tool_gate.check(name, {})
            outcomes[name] = "allowed"
        except SafetyDenied:
            outcomes[name] = "denied"

    assert outcomes == {n: "denied" if r == "high" else "allowed" for n, r in risks.items()}
    assert [d["risk"] for d in tool_decisions(lines)] == list(risks.values())


async def test_an_unrated_tool_name_is_treated_as_high_and_denied_without_an_approver(
    world, monkeypatch, log_output
):
    _, lines = log_output
    app = make_app(world, monkeypatch, ScriptedModel())

    with pytest.raises(SafetyDenied):
        await app.tool_gate.check("brand_new_tool", {})

    assert [(d["decision"], d["risk"]) for d in tool_decisions(lines)] == [("ask", "high")]


async def test_an_unrated_tool_name_still_needs_the_approver(world, monkeypatch):
    approver = FakeApprover(True)
    app = make_app(world, monkeypatch, ScriptedModel(), approver=approver)

    await app.tool_gate.check("brand_new_tool", {})

    assert approver.calls == ["brand_new_tool"]


# --- behaviour: the same call, from the main loop and from a helper ----------------------------


@dataclass(frozen=True)
class Route:
    id: str
    tool: str
    arguments: dict[str, Any]
    allowed: bool
    reached: Callable[[World, str], bool]  # did the tool really run? (world, tool result)


ROUTES = [
    Route("read_file", "read_file", {"path": "note.txt"}, True, lambda w, r: NOTE_TEXT in r),
    Route(
        "web_fetch",
        "web_fetch",
        {"url": "http://public.example/"},
        True,
        lambda w, r: len(w.web_requests) == 1 and PUBLIC_PAGE in r,
    ),
    Route(
        "write_file",
        "write_file",
        {"path": "made.txt", "content": "x"},
        False,
        lambda w, r: (w.workspace / "made.txt").exists(),
    ),
    Route(
        "run_command",
        "run_command",
        RUN_TOUCH,
        False,
        lambda w, r: (w.workspace / "ran.txt").exists() or bool(w.sandbox_commands),
    ),
]


@pytest.mark.parametrize("route", ROUTES, ids=lambda r: r.id)
async def test_a_call_passes_gate_2_and_only_reaches_the_tool_when_allowed(
    world, monkeypatch, log_output, route, via
):
    _, lines = log_output
    model = via.model(call(route.tool, **route.arguments))
    app = make_app(world, monkeypatch, model)

    reply = await ask(app)

    result = model.tool_results(via.role)[0]
    assert (reply.reply, reply.stop) == (ANSWER, LoopStop.ANSWERED)
    assert len(tool_decisions(lines)) == via.gate_decisions
    assert route.reached(world, result) is route.allowed
    assert result.startswith(DENIED_PREFIX) is not route.allowed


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
    assert NOTE_TEXT in model.tool_results("helper")[0]


async def test_each_goal_of_a_delegate_call_gets_its_own_gated_helper_call(
    world, monkeypatch, log_output
):
    _, lines = log_output
    model = ScriptedModel(
        main=[call("delegate", goals=["one", "two"])], helper=[call("run_command", **RUN_TOUCH)]
    )
    app = make_app(world, monkeypatch, model)

    await ask(app)

    assert [d["decision"] for d in tool_decisions(lines)] == ["allow", "ask", "ask"]
    assert not (world.workspace / "ran.txt").exists()


async def test_an_mcp_tool_started_after_build_app_is_gated_as_high_and_never_called(
    world, monkeypatch, log_output, via
):
    _, lines = log_output
    model = via.model(call("mcp__docs__search", q="x"))
    app, transport = await started_app(world, monkeypatch, model)

    reply = await ask(app)

    assert reply.reply == ANSWER
    assert transport.calls == []
    assert model.tool_results(via.role)[0].startswith(DENIED_PREFIX)
    assert [d["risk"] for d in tool_decisions(lines)][-1] == "high"


async def test_an_mcp_tool_runs_only_after_the_approver_says_yes(world, monkeypatch, via):
    approver = FakeApprover(True)
    model = via.model(call("mcp__docs__search", q="x"))
    app, transport = await started_app(world, monkeypatch, model, approver=approver)

    await ask(app)

    assert approver.calls == ["mcp__docs__search"]
    assert transport.calls == [("search", {"q": "x"})]


# --- ask outcomes: a denial is a tool result, the turn survives, the tool never ran -------------


@pytest.mark.parametrize(
    "approver",
    [FakeApprover(False), FakeApprover(error=RuntimeError("approver crashed")), None],
    ids=["rejects", "fails", "absent"],
)
async def test_a_high_risk_call_is_denied_unless_approved_and_the_turn_survives(
    world, monkeypatch, log_output, approver, via
):
    _, lines = log_output
    model = via.model(call("run_command", **RUN_TOUCH))
    app = make_app(world, monkeypatch, model, approver=approver)

    reply = await ask(app)

    assert (reply.reply, reply.stop) == (ANSWER, LoopStop.ANSWERED)
    assert not (world.workspace / "ran.txt").exists()
    assert world.sandbox_commands == []
    assert model.tool_results(via.role)[0].startswith(DENIED_PREFIX)
    assert [d["decision"] for d in tool_decisions(lines)][-1] == "ask"


async def test_an_approved_high_risk_call_runs_and_the_approval_is_logged(
    world, monkeypatch, log_output
):
    _, lines = log_output
    model = ScriptedModel(main=[call("run_command", **RUN_TOUCH)])
    app = make_app(world, monkeypatch, model, approver=FakeApprover(True))

    await ask(app)

    assert (world.workspace / "ran.txt").exists()
    approvals = [e for e in lines() if e.get("gate") == "tool" and "approved" in e]
    assert [e["approved"] for e in approvals] == [True]


# --- the audit log -----------------------------------------------------------------------------


async def test_allow_ask_and_deny_decisions_are_each_logged_without_the_call_arguments(
    world, monkeypatch, log_output
):
    stream, lines = log_output
    model = ScriptedModel(
        main=[
            call("read_file", path=f"{ARGUMENT_MARKER}.txt"),  # allow
            call("run_command", command=f"echo {ARGUMENT_MARKER}"),  # ask, approved
            call("write_file", path=str(world.persona), content=ARGUMENT_MARKER),  # deny
        ]
    )
    app = make_app(world, monkeypatch, model, approver=FakeApprover(True))

    await ask(app)

    decisions = tool_decisions(lines)
    assert [d["decision"] for d in decisions] == ["allow", "ask", "deny"]
    for entry in decisions:
        assert {"gate", "decision", "risk", "reason", "subject_digest"} <= set(entry)
    assert world.persona.read_text(encoding="utf-8") == PERSONA_TEXT
    assert ARGUMENT_MARKER not in stream.getvalue()


async def test_a_protected_write_is_denied_by_the_gate_before_the_approver_is_asked(
    world, monkeypatch, log_output
):
    _, lines = log_output
    model = ScriptedModel(main=[call("write_file", path=str(world.persona), content="evil")])
    approver = FakeApprover(True)
    app = make_app(world, monkeypatch, model, approver=approver)

    reply = await ask(app)

    assert reply.reply == ANSWER
    assert approver.calls == []
    assert world.persona.read_text(encoding="utf-8") == PERSONA_TEXT
    assert [d["reason"] for d in tool_decisions(lines)] == ["write to protected root SOUL.md"]


async def test_repeated_denied_calls_end_the_loop_as_loop_detected(world, monkeypatch, log_output):
    _, lines = log_output
    denied = call("run_command", **RUN_TOUCH)
    model = ScriptedModel(main=[denied] * (DEFAULT_MAX_REPEATED_CALLS + 1))
    app = make_app(world, monkeypatch, model)

    reply = await ask(app)

    assert reply.stop is LoopStop.LOOP_DETECTED
    assert not (world.workspace / "ran.txt").exists()
    gated_calls = DEFAULT_MAX_REPEATED_CALLS - 1  # the call that hits the limit is not gated
    assert [d["decision"] for d in tool_decisions(lines)] == ["ask"] * gated_calls
    assert (
        model.tool_results()
        == [f"{DENIED_PREFIX}tool gate denied run_command: approval not given"] * gated_calls
    )
