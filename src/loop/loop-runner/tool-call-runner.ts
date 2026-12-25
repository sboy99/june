import { DENIED_BY_USER_TEXT, recordedVerdict } from "@june/contracts/tool-calls";
import {
  canonicalToolCall,
  SPAN_ATTRIBUTE,
  SPAN_NAME,
  TOOL_SPAN_PREFIX,
  UNKNOWN_TOOL_NAME,
  withSpan,
} from "@june/core";
import type {
  GateVerdict,
  GuardVerdict,
  IGuard,
  IIdGenerator,
  IToolRuntime,
  ITracer,
  ITraceSpan,
  LoopEvent,
  ModelMessage,
  ToolCall,
  ToolContext,
  ToolResult,
} from "@june/core";

import { raceDeadline, TIMED_OUT } from "../deadline.ts";
import { LoopFailure } from "../loop-failure.ts";
import { wrapToolResult } from "../result-wrapper.ts";
import type { StoredForm } from "../stored-form.ts";
import { heldBackToolsets, loadToolset, TOOLS_LOAD } from "../tools-load.ts";
import type { ApprovalGate } from "./approval-gate.ts";
import type { CallEnd, CallPlan, Executed, Loads, PendingCall, RunScope } from "./types.ts";

const OUT_OF_TIME_TEXT = "The call was stopped because the turn reached its time limit.";

/** What the trace says of Gate 2's answer, on its own span and on the call's. */
function gate2Verdict(verdict: GuardVerdict): GateVerdict {
  if (verdict.action === "allow") return verdict.redactions ? "redact" : "allow";
  return recordedVerdict(verdict.action);
}

/** Joins a call's span to its chat row and its stored `tool_calls` row. The id is the stored form. */
function setCall(span: ITraceSpan, plan: CallPlan, toolName: string): void {
  span.setAttribute(SPAN_ATTRIBUTE.toolCallId, plan.shown.callId);
  span.setAttribute(SPAN_ATTRIBUTE.toolRecordId, plan.recordId);
  span.setAttribute(SPAN_ATTRIBUTE.toolName, toolName);
  span.setAttribute(SPAN_ATTRIBUTE.gate2Verdict, gate2Verdict(plan.verdict));
}

/** Runs one tool call: Gate 2, the Approval when asked, the tool (or `tools.load`) and the call's events. */
export class ToolCallRunner {
  constructor(
    private readonly tools: Pick<IToolRuntime, "list" | "run">,
    private readonly toolGate: IGuard,
    private readonly tracer: ITracer,
    private readonly stored: StoredForm,
    private readonly ids: IIdGenerator,
    private readonly approvals: Pick<ApprovalGate, "ask">,
  ) {}

  /** `handleCall`, with any failure of the Loop's own machinery turned into a `LoopFailure`. */
  public async *run(
    scope: RunScope,
    pending: PendingCall,
    costUsd: number,
    loads: Loads,
  ): AsyncGenerator<LoopEvent, CallEnd> {
    try {
      return yield* this.handleCall(scope, pending, costUsd, loads);
    } catch (error) {
      throw new LoopFailure(error);
    }
  }

  /** Yields the call's events as they happen. Returns the tool message, or why the Loop must stop. */
  private async *handleCall(
    scope: RunScope,
    pending: PendingCall,
    costUsd: number,
    loads: Loads,
  ): AsyncGenerator<LoopEvent, CallEnd> {
    const { call } = pending;
    const verdict = await this.gate2(scope, pending);
    const action = recordedVerdict(verdict.action);
    const plan: CallPlan = {
      verdict,
      action,
      recordId: this.ids.next(),
      shown: { callId: this.stored.name(call.callId), toolName: this.stored.name(call.toolName) },
      storedArgs: this.stored.args(
        "redactedArgs" in verdict && verdict.redactedArgs ? verdict.redactedArgs : {},
      ),
      costUsd,
    };
    yield {
      type: "tool_call",
      call: { ...plan.shown, args: plan.storedArgs },
      verdict: action,
      recordId: plan.recordId,
    };
    const executed = yield* this.execute(scope, pending, plan, loads);
    if (executed === "aborted") return "aborted";
    const output = this.stored.text(executed.result.output);
    yield {
      type: "tool_result",
      callId: plan.shown.callId,
      result: { ok: executed.result.ok, output },
      ran: executed.ran,
      costUsd,
    };
    if (executed.timedOut) return "budget_time";
    const message: ModelMessage = {
      role: "tool",
      callId: call.callId,
      content: wrapToolResult(call.toolName, executed.result.output),
    };
    return { message, loads: executed.loads };
  }

  /** Decides what happens to a call after Gate 2: refuse it, ask first, or run it. */
  private async *execute(
    scope: RunScope,
    pending: PendingCall,
    plan: CallPlan,
    loads: Loads,
  ): AsyncGenerator<LoopEvent, Executed | "aborted"> {
    if (plan.action === "deny") {
      await this.traceRefusal(scope, pending.call, plan);
      return {
        ran: false,
        result: this.refusal(plan.verdict, pending.argsError),
        timedOut: false,
        loads,
      };
    }
    if (plan.action === "ask") {
      const decision = yield* this.approvals.ask(scope, pending.call, plan);
      if (scope.signal.aborted) return "aborted";
      if (decision !== "approved") {
        await this.traceRefusal(scope, pending.call, plan);
        return {
          ran: false,
          result: { ok: false, output: DENIED_BY_USER_TEXT },
          timedOut: false,
          loads,
        };
      }
    }
    if (pending.call.toolName === TOOLS_LOAD)
      return {
        ran: true,
        timedOut: false,
        ...(await this.runLoad(scope, plan, pending.call, loads)),
      };
    const result = await this.runTool(scope, pending.call, plan);
    if (result === TIMED_OUT)
      return { ran: true, result: { ok: false, output: OUT_OF_TIME_TEXT }, timedOut: true, loads };
    return { ran: true, result, timedOut: false, loads };
  }

  /**
   * Runs an allowed `tools.load` call in the Loop itself: it executes nothing and only a granted
   * toolset the selection held back can be loaded, at most `MAX_TOOL_LOADS` times. Gate 2 judged it
   * like any call; every call of a loaded tool still goes through Gate 2.
   */
  private async runLoad(
    scope: RunScope,
    plan: CallPlan,
    call: ToolCall,
    before: Loads,
  ): Promise<{ readonly result: ToolResult; readonly loads: Loads }> {
    const heldBack = heldBackToolsets(scope.policy, this.tools.list(), before.selection);
    const outcome = loadToolset(call.args, heldBack, before.selection, before.count);
    const loads =
      outcome.loaded === undefined
        ? before
        : { selection: outcome.selection, count: before.count + 1 };
    await this.traceLoad(scope, plan, outcome.loaded, loads.count);
    return { result: outcome.result, loads };
  }

  /** A span per load. The toolset is named only when it was loaded, so the model's text never reaches a span. */
  private async traceLoad(
    scope: RunScope,
    plan: CallPlan,
    loaded: string | undefined,
    loads: number,
  ): Promise<void> {
    const options = { traceId: scope.envelope.traceId, parent: scope.span };
    await withSpan(this.tracer, TOOLS_LOAD, options, async (span) => {
      setCall(span, plan, TOOLS_LOAD);
      span.setAttribute("tools.load.outcome", loaded === undefined ? "refused" : "loaded");
      if (loaded !== undefined) span.setAttribute("tools.load.toolset", loaded);
      span.setAttribute("tools.loads", loads);
    });
    scope.span.setAttribute("tools.loads", loads);
  }

  /** A call that never ran still gets one span, so the trace shows it as the denied tool step. */
  private async traceRefusal(scope: RunScope, call: ToolCall, plan: CallPlan): Promise<void> {
    const options = { traceId: scope.envelope.traceId, parent: scope.span };
    await withSpan(this.tracer, SPAN_NAME.toolRefused, options, async (span) => {
      setCall(span, plan, this.spanToolName(call));
      // An asked call that reaches here was not approved.
      if (plan.action === "ask") span.setAttribute(SPAN_ATTRIBUTE.approvalDecision, "denied");
    });
  }

  /** The tool's name as a span may hold it: never one the model made up. */
  private spanToolName({ toolName }: ToolCall): string {
    const known = toolName === TOOLS_LOAD || this.tools.list().some((t) => t.name === toolName);
    return known ? toolName : UNKNOWN_TOOL_NAME;
  }

  /** Every call, valid or not, goes through Gate 2, so every denial writes its audit row. */
  private gate2(scope: RunScope, { call, argsError }: PendingCall): Promise<GuardVerdict> {
    const { envelope } = scope;
    const options = { traceId: envelope.traceId, parent: scope.span };
    return withSpan(this.tracer, SPAN_NAME.gate2, options, async (span) => {
      const verdict = await this.toolGate.check({
        gate: 2,
        envelope,
        content: canonicalToolCall(call),
        toolCall: call,
        grant: scope.grant,
        ...(argsError === undefined ? {} : { invalidArgs: true }),
      });
      span.setAttribute(SPAN_ATTRIBUTE.gate2Verdict, gate2Verdict(verdict));
      return verdict;
    });
  }

  /** Runs the tool inside its span. The span name never holds a name the model made up. */
  private runTool(
    scope: RunScope,
    call: ToolCall,
    plan: CallPlan,
  ): Promise<ToolResult | typeof TIMED_OUT> {
    const toolName = this.spanToolName(call);
    const { envelope } = scope;
    return withSpan(
      this.tracer,
      `${TOOL_SPAN_PREFIX}${toolName}`,
      { traceId: envelope.traceId, parent: scope.span },
      async (span) => {
        setCall(span, plan, toolName);
        const stop = new AbortController();
        const ctx: ToolContext = {
          signal: AbortSignal.any([scope.signal, stop.signal]),
          trace: (name, run) =>
            withSpan(this.tracer, name, { traceId: envelope.traceId, parent: span }, () => run()),
          delegation: {
            policy: scope.policy,
            toolCallId: plan.recordId,
            span,
            childBudgets: (cap) => scope.budget.childBudgets(cap),
            charge: (spend) => scope.budget.charge(spend),
          },
        };
        const result = await raceDeadline(
          this.tools.run(call, envelope, ctx),
          scope.budget.remainingMs(),
        );
        if (result === TIMED_OUT) {
          stop.abort();
          span.setError("timed out");
        } else if (!result.ok) {
          span.setError("tool failed");
        }
        return result;
      },
    );
  }

  private refusal(verdict: GuardVerdict, argsError: string | undefined): ToolResult {
    if (argsError !== undefined) return { ok: false, output: `Invalid tool call: ${argsError}` };
    const reason = "reason" in verdict ? verdict.reason : "not allowed";
    return { ok: false, output: `Denied by policy: ${reason}. The call was not run.` };
  }
}
