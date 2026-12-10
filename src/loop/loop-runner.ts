import {
  ALL_TOOLS,
  canonicalToolCall,
  estimateToolSpecsTokens,
  METRIC,
  sha256Hex,
  withSpan,
  withSpanStream,
} from "@june/core";
import type {
  ApprovalDecision,
  Envelope,
  GuardVerdict,
  IApprovalPause,
  IAuditLog,
  IClock,
  IGuard,
  IIdGenerator,
  ILoopRunner,
  IMetrics,
  IModelGateway,
  IToolMatcher,
  IToolOffer,
  IToolRuntime,
  ITracer,
  ITraceSpan,
  LoopEvent,
  ModelMessage,
  ModelUsage,
  PendingApproval,
  Policy,
  StopReason,
  ToolArgs,
  ToolCall,
  ToolContext,
  ToolQuery,
  ToolResult,
  ToolRule,
  ToolSelection,
  ToolSpec,
  ToolVerdict,
} from "@june/core";

import { type BudgetStop, BudgetTracker } from "./budget-tracker.ts";
import type { ContextCompactor } from "./context-compactor.ts";
import { abandon, raceDeadline, TIMED_OUT } from "./deadline.ts";
import { estimateMessagesTokens } from "./estimate-messages.ts";
import { LoopFailure } from "./loop-failure.ts";
import { offeredTools } from "./offered-tools.ts";
import type { PriceTable } from "./price-table.ts";
import { wrapToolResult } from "./result-wrapper.ts";
import type { StoredForm } from "./stored-form.ts";
import {
  heldBackToolsets,
  isLoadGranted,
  loadToolset,
  MAX_TOOL_LOADS,
  TOOLS_LOAD,
  toolsLoadSpec,
  withLoadRule,
} from "./tools-load.ts";
import type { SelectScope, ToolsetSelector } from "./toolset-selector.ts";

const DENIED_BY_USER_TEXT = "The user denied this call, or did not answer in time. It was not run.";
const OUT_OF_TIME_TEXT = "The call was stopped because the turn reached its time limit.";
/** Span name for a tool the registry does not know: the model chose the name, so it must not reach a span. */
const UNKNOWN_TOOL_SPAN = "tool.unknown";
const CLOSING_TEXT: Record<BudgetStop, string> = {
  budget_steps: "I stopped because I reached the step limit for one turn.",
  budget_tokens: "I stopped because I reached the token limit for one turn.",
  budget_cost: "I stopped because I reached the cost limit for one turn.",
  budget_time: "I stopped because I reached the time limit for one turn.",
};

/** A tool call as the model made it, before Gate 2. */
interface PendingCall {
  readonly call: ToolCall;
  readonly argsError: string | undefined;
}

interface StepOutcome {
  readonly text: string;
  readonly calls: readonly PendingCall[];
  readonly model: string;
  readonly usage: ModelUsage;
  /** The model stream was cut off because the wall-clock budget ran out. */
  readonly timedOut: boolean;
}

/** What a Loop needs beyond its collaborators for budgets, compaction, Approvals and the audit trail. */
export interface LoopSupport {
  readonly audit: IAuditLog;
  /** Pauses the Loop on an `ask` verdict until a person answers. */
  readonly approvals: IApprovalPause;
  readonly prices: PriceTable;
  readonly compactor: ContextCompactor;
  /** Output reserve of the Tier window, sent as `max_tokens` on every model request. */
  readonly reserveTokens: number;
  /** Clock for the wall-clock budget and event times; tests inject one. */
  readonly clock: IClock;
  readonly ids: IIdGenerator;
  /** Receives `model.cost_usd` per model call. */
  readonly metrics?: IMetrics;
  /** Picks the offered toolsets by intent. Absent: every granted tool is offered. */
  readonly selector?: Pick<ToolsetSelector, "select">;
  /** One line per built-in toolset, listed by `tools.load`; an MCP server is described by its tools. */
  readonly toolsetDescriptions?: Readonly<Record<string, string>>;
}

/** Facts that hold for the whole run of one Loop. */
interface RunScope {
  readonly envelope: Envelope;
  readonly policy: Policy;
  /** Aborts when the client goes away. */
  readonly signal: AbortSignal;
  readonly span: ITraceSpan;
  /** Wall-clock and cost tracking. An Approval wait must run inside `budget.pausedDuring`. */
  readonly budget: BudgetTracker;
  /** The Grant Gate 2 judges every call with: the Policy's rules, then the implicit `tools.load` rule. */
  readonly grant: readonly ToolRule[];
}

/** The offered toolsets and the loads made so far (at most `MAX_TOOL_LOADS`); each `tools.load` adds one toolset. */
interface Loads {
  readonly selection: ToolSelection;
  readonly count: number;
}

/** What a running Loop has accumulated after its last Step. Each Step returns a new one. */
interface Progress {
  readonly messages: readonly ModelMessage[];
  readonly usage: ModelUsage;
  readonly model: string;
  readonly steps: number;
  /** The offered specs are recomputed from this every Step. */
  readonly loads: Loads;
}

/** What one Step offers the model. */
interface Offer {
  readonly specs: readonly ToolSpec[];
  /** Estimated tokens of `specs`; they share the input budget with the messages. */
  readonly tokens: number;
}

/** How one Step ended: a reason to stop, `next` to go on, or `aborted` when the client left. */
type StepEnd = StopReason | "next" | "aborted";
interface StepResult {
  readonly end: StepEnd;
  readonly progress: Progress;
}
/** A finished tool call: the tool message and the loads after it (changed only by `tools.load`). */
interface CallDone {
  readonly message: ModelMessage;
  readonly loads: Loads;
}
/** How one tool call ended: done, or why the Loop must stop. */
type CallEnd = CallDone | "aborted" | "budget_time";
/** How the tool calls of one Step ended, with the tool messages produced before any stop. */
interface CallsEnd {
  readonly end: "next" | "aborted" | "budget_time";
  readonly messages: readonly ModelMessage[];
  readonly loads: Loads;
}

interface CallPlan {
  readonly verdict: GuardVerdict;
  readonly action: ToolVerdict;
  readonly recordId: string;
  /** The stored form of the call's name and id, safe for events, rows and spans. */
  readonly shown: { readonly callId: string; readonly toolName: string };
  readonly storedArgs: ToolArgs;
  readonly costUsd: number;
}

interface Executed {
  readonly ran: boolean;
  readonly result: ToolResult;
  readonly timedOut: boolean;
  readonly loads: Loads;
}

const addUsage = (a: ModelUsage, b: ModelUsage): ModelUsage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
});

/**
 * Runs the Steps of a Turn: stream the model, pass each tool call through Gate 2, run allowed
 * calls, return wrapped results, repeat until the model answers with no tool calls or a budget
 * trips (steps, tokens, cost or wall-clock; see `BudgetTracker`). The wall-clock budget is enforced
 * while the model streams and while a tool runs, not only between Steps. Events carry the stored
 * form of the tool name, call id, args and output, never the raw values. An `ask` verdict pauses
 * the Loop on an Approval: `approval_requested` goes out, the Loop waits (`awaitApproval` is the one
 * place it blocks, inside `budget.pausedDuring`), then `approval_decided` goes out and the call runs
 * only if approved. A failure inside the Loop's own machinery is a `LoopFailure`.
 */
export class LoopRunner implements ILoopRunner, IToolOffer, IToolMatcher {
  constructor(
    private readonly gateway: IModelGateway,
    private readonly tools: IToolRuntime,
    private readonly toolGate: IGuard,
    private readonly tracer: ITracer,
    private readonly stored: StoredForm,
    private readonly support: LoopSupport,
  ) {}

  run(
    envelope: Envelope,
    context: readonly ModelMessage[],
    policy: Policy,
    signal: AbortSignal,
    parentSpan?: ITraceSpan,
    selection?: ToolSelection,
  ): AsyncGenerator<LoopEvent> {
    const options = { traceId: envelope.traceId, ...(parentSpan ? { parent: parentSpan } : {}) };
    return withSpanStream(this.tracer, "loop", options, (span) =>
      this.runSelected({ envelope, policy, signal, span }, context, selection),
    );
  }

  /** The specs a Loop's first Step offers: later Steps change only through `tools.load`. */
  offeredSpecs(policy: Policy, selection: ToolSelection = ALL_TOOLS): readonly ToolSpec[] {
    return this.offer(policy, { selection, count: 0 }).specs;
  }

  /** Tool matching for every Loop (Turns, Runs, sub-agents): the `ToolsetSelector`, or every granted tool without one. */
  async select(policy: Policy, query: ToolQuery, scope: SelectScope): Promise<ToolSelection> {
    const { selector } = this.support;
    return selector ? selector.select(policy, this.tools.list(), query, scope) : ALL_TOOLS;
  }

  /** Selects the toolsets when the caller did not (a Run, a sub-agent), then runs the Steps. */
  private async *runSelected(
    base: Pick<RunScope, "envelope" | "policy" | "signal" | "span">,
    context: readonly ModelMessage[],
    given: ToolSelection | undefined,
  ): AsyncGenerator<LoopEvent> {
    const scope = { traceId: base.envelope.traceId, parent: base.span };
    const selection =
      given ?? (await this.select(base.policy, { text: lastUserText(context) }, scope));
    base.span.setAttribute("tools.selection", selection.mode);
    const budget = new BudgetTracker(base.policy.budgets, this.support.prices, this.support.clock);
    yield* this.runLoop(
      { ...base, budget, grant: withLoadRule(base.policy.grant) },
      context,
      selection,
    );
  }

  /**
   * The specs one Step offers: the selected granted tools, then `tools.load` while a granted toolset
   * is held back, the Loop has loads left and the Policy does not deny it. Sorted, so an unchanged
   * selection keeps its prefix.
   */
  private offer(policy: Policy, { selection, count }: Loads): Offer {
    const tools = this.tools.list();
    const heldBack = heldBackToolsets(policy, tools, selection);
    const selected = offeredTools(policy, tools, selection);
    const canLoad = heldBack.length > 0 && count < MAX_TOOL_LOADS && isLoadGranted(policy);
    const specs = canLoad
      ? [...selected, toolsLoadSpec(heldBack, tools, this.support.toolsetDescriptions ?? {})]
      : selected;
    return { specs, tokens: estimateToolSpecsTokens(specs) };
  }

  private async *runLoop(
    scope: RunScope,
    context: readonly ModelMessage[],
    selection: ToolSelection,
  ): AsyncGenerator<LoopEvent> {
    const start: Progress = {
      messages: context,
      usage: { inputTokens: 0, outputTokens: 0 },
      model: "",
      steps: 0,
      loads: { selection, count: 0 },
    };
    const { stop: stopReason, progress } = yield* this.runSteps(scope, context.length, start);
    if (stopReason === "aborted") return;
    if (stopReason !== "end") yield { type: "delta", text: CLOSING_TEXT[stopReason] };
    await this.auditStop(scope.envelope, stopReason);
    yield {
      type: "done",
      stopReason,
      steps: progress.steps,
      model: progress.model,
      usage: progress.usage,
      costUsd: scope.budget.costUsd,
    };
  }

  private async *runSteps(
    scope: RunScope,
    contextLength: number,
    start: Progress,
  ): AsyncGenerator<
    LoopEvent,
    { readonly stop: StopReason | "aborted"; readonly progress: Progress }
  > {
    let progress = start;
    for (;;) {
      if (scope.signal.aborted) return { stop: "aborted", progress };
      const exceeded = scope.budget.exceeded();
      if (exceeded !== undefined) return { stop: exceeded, progress };
      const step = yield* this.runStep(scope, contextLength, progress);
      progress = step.progress;
      if (step.end !== "next") return { stop: step.end, progress };
    }
  }

  private async *runStep(
    scope: RunScope,
    contextLength: number,
    before: Progress,
  ): AsyncGenerator<LoopEvent, StepResult> {
    scope.budget.recordStep();
    const offer = this.offer(scope.policy, before.loads);
    const messages = this.support.compactor.compact(before.messages, contextLength, offer.tokens);
    const counted: Progress = { ...before, messages, steps: before.steps + 1 };
    // Nothing left to cut (the context before the Loop, or loaded tool definitions): stop rather than overflow the window.
    if (this.support.compactor.overBy(messages, offer.tokens) > 0)
      return { end: "budget_tokens", progress: counted };
    const step: { outcome?: StepOutcome } = {};
    yield* this.streamStep(scope, messages, offer.specs, step);
    const { outcome } = step;
    if (outcome === undefined) return { end: "aborted", progress: counted };
    const progress: Progress = {
      ...counted,
      usage: addUsage(counted.usage, outcome.usage),
      model: outcome.model || counted.model,
    };
    const stepCost = scope.budget.recordUsage(outcome.model, outcome.usage);
    if (stepCost > 0)
      this.support.metrics?.counter(METRIC.modelCostUsd, { model: outcome.model }, stepCost);
    if (outcome.timedOut) return { end: "budget_time", progress };
    if (outcome.calls.length === 0) return { end: "end", progress };
    const exceeded = scope.budget.exceeded();
    if (exceeded !== undefined && exceeded !== "budget_steps") return { end: exceeded, progress };
    const calls = yield* this.runCalls(
      scope,
      outcome.calls,
      stepCost / outcome.calls.length,
      progress.loads,
    );
    if (calls.end !== "next")
      return { end: calls.end, progress: { ...progress, loads: calls.loads } };
    const assistant: ModelMessage = {
      role: "assistant",
      content: outcome.text,
      toolCalls: outcome.calls.map((c) => c.call),
    };
    return {
      end: "next",
      progress: {
        ...progress,
        messages: [...messages, assistant, ...calls.messages],
        loads: calls.loads,
      },
    };
  }

  /** Runs a Step's tool calls in order; a `tools.load` changes the loads the calls after it see. */
  private async *runCalls(
    scope: RunScope,
    calls: readonly PendingCall[],
    costUsd: number,
    start: Loads,
  ): AsyncGenerator<LoopEvent, CallsEnd> {
    let loads = start;
    let messages: readonly ModelMessage[] = [];
    for (const pending of calls) {
      const end = yield* this.guardedCall(scope, pending, costUsd, loads);
      if (typeof end === "string") return { end, messages, loads };
      loads = end.loads;
      messages = [...messages, end.message];
    }
    return { end: "next", messages, loads };
  }

  /**
   * Runs an allowed `tools.load` call in the Loop itself: it executes nothing and only a granted
   * toolset the selection held back can be loaded, at most `MAX_TOOL_LOADS` times. Gate 2 judged it
   * like any call; every call of a loaded tool still goes through Gate 2.
   */
  private async runLoad(
    scope: RunScope,
    call: ToolCall,
    before: Loads,
  ): Promise<{ readonly result: ToolResult; readonly loads: Loads }> {
    const heldBack = heldBackToolsets(scope.policy, this.tools.list(), before.selection);
    const outcome = loadToolset(call.args, heldBack, before.selection, before.count);
    const loads =
      outcome.loaded === undefined
        ? before
        : { selection: outcome.selection, count: before.count + 1 };
    await this.traceLoad(scope, outcome.loaded, loads.count);
    return { result: outcome.result, loads };
  }

  /** A span per load. The toolset is named only when it was loaded, so the model's text never reaches a span. */
  private async traceLoad(
    scope: RunScope,
    loaded: string | undefined,
    loads: number,
  ): Promise<void> {
    const options = { traceId: scope.envelope.traceId, parent: scope.span };
    await withSpan(this.tracer, TOOLS_LOAD, options, async (span) => {
      span.setAttribute("tools.load.outcome", loaded === undefined ? "refused" : "loaded");
      if (loaded !== undefined) span.setAttribute("tools.load.toolset", loaded);
      span.setAttribute("tools.loads", loads);
    });
    scope.span.setAttribute("tools.loads", loads);
  }

  /** `handleCall`, with any failure of the Loop's own machinery turned into a `LoopFailure`. */
  private async *guardedCall(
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

  /** Streams one model call, forwarding text as it arrives. The outcome lands in `into`; none means the client left. */
  private streamStep(
    scope: RunScope,
    messages: readonly ModelMessage[],
    specs: readonly ToolSpec[],
    into: { outcome?: StepOutcome },
  ): AsyncGenerator<LoopEvent> {
    const options = { traceId: scope.envelope.traceId, parent: scope.span };
    return withSpanStream(this.tracer, "step", options, (stepSpan) =>
      this.consumeModel(scope, messages, specs, stepSpan, into),
    );
  }

  private async *consumeModel(
    scope: RunScope,
    messages: readonly ModelMessage[],
    specs: readonly ToolSpec[],
    stepSpan: ITraceSpan,
    into: { outcome?: StepOutcome },
  ): AsyncGenerator<LoopEvent> {
    const cutOff = new AbortController();
    const request = {
      envelope: scope.envelope,
      messages,
      maxTokens: this.support.reserveTokens,
      signal: AbortSignal.any([scope.signal, cutOff.signal]),
      parentSpan: stepSpan,
      ...(specs.length > 0 ? { tools: specs } : {}),
    };
    const iterator = this.gateway.stream(request, "main")[Symbol.asyncIterator]();
    let text = "";
    let model = "";
    let usage: ModelUsage | undefined;
    let timedOut = false;
    const calls: PendingCall[] = [];
    try {
      for (;;) {
        const next = await raceDeadline(iterator.next(), scope.budget.remainingMs());
        if (next === TIMED_OUT) {
          timedOut = true;
          cutOff.abort();
          break;
        }
        if (next.done) break;
        const chunk = next.value;
        if (chunk.type === "delta") {
          text += chunk.text;
          yield { type: "delta", text: chunk.text };
        } else if (chunk.type === "thinking") {
          yield { type: "thinking" };
        } else if (chunk.type === "tool_call") {
          const { callId, toolName, args, argsError } = chunk;
          calls.push({ call: { callId, toolName, args }, argsError });
        } else {
          model = chunk.model;
          usage = chunk.usage;
        }
      }
    } finally {
      // `for await` would do this for us; the manual loop needs it so the provider stream is released.
      if (timedOut || scope.signal.aborted) abandon(Promise.resolve(iterator.return?.(undefined)));
    }
    if (scope.signal.aborted) return;
    into.outcome = {
      text,
      calls,
      model,
      usage: usage ?? estimateUsage(messages, text, calls),
      timedOut,
    };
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
    const action = verdict.action === "allow" || verdict.action === "ask" ? verdict.action : "deny";
    const plan: CallPlan = {
      verdict,
      action,
      recordId: this.support.ids.next(),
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
      return {
        ran: false,
        result: this.refusal(plan.verdict, pending.argsError),
        timedOut: false,
        loads,
      };
    }
    if (plan.action === "ask") {
      const decision = yield* this.askApproval(scope, pending.call, plan);
      if (scope.signal.aborted) return "aborted";
      if (decision !== "approved")
        return {
          ran: false,
          result: { ok: false, output: DENIED_BY_USER_TEXT },
          timedOut: false,
          loads,
        };
    }
    if (pending.call.toolName === TOOLS_LOAD)
      return { ran: true, timedOut: false, ...(await this.runLoad(scope, pending.call, loads)) };
    const result = await this.runTool(scope, pending.call, plan.recordId);
    if (result === TIMED_OUT)
      return { ran: true, result: { ok: false, output: OUT_OF_TIME_TEXT }, timedOut: true, loads };
    return { ran: true, result, timedOut: false, loads };
  }

  /** Opens an Approval, tells the client, waits for the decision, tells the client the wait is over. */
  private async *askApproval(
    scope: RunScope,
    call: ToolCall,
    plan: CallPlan,
  ): AsyncGenerator<LoopEvent, ApprovalDecision> {
    const pending = await this.support.approvals.open(scope.envelope, call, {
      toolCallId: plan.recordId,
      timeoutMs: scope.policy.budgets.approvalTimeoutMs,
      signal: scope.signal,
    });
    const { callId, toolName } = plan.shown;
    yield {
      type: "approval_requested",
      approvalId: pending.approvalId,
      callId,
      toolName,
      args: plan.storedArgs,
    };
    const decision = await scope.budget.pausedDuring(() => this.awaitApproval(scope, pending));
    yield { type: "approval_decided", approvalId: pending.approvalId, callId, decision };
    return decision;
  }

  /** The only place the Loop blocks on a person; callers wrap it in `budget.pausedDuring`. */
  private awaitApproval(scope: RunScope, pending: PendingApproval): Promise<ApprovalDecision> {
    const options = { traceId: scope.envelope.traceId, parent: scope.span };
    return withSpan(this.tracer, "approval.wait", options, () => pending.decision);
  }

  /** The audit row stores a hash only; the Stop reason is a small enum, so it can be checked against `sha256Hex(reason)`. */
  private async auditStop(envelope: Envelope, stopReason: StopReason): Promise<void> {
    await this.support.audit.append({
      envelope,
      action: "loop.stopped",
      payloadHash: await sha256Hex(stopReason),
      occurredAt: this.support.clock.now().toISOString(),
    });
  }

  /** Every call, valid or not, goes through Gate 2, so every denial writes its audit row. */
  private gate2(scope: RunScope, { call, argsError }: PendingCall): Promise<GuardVerdict> {
    const { envelope } = scope;
    return withSpan(this.tracer, "gate2", { traceId: envelope.traceId, parent: scope.span }, () =>
      this.toolGate.check({
        gate: 2,
        envelope,
        content: canonicalToolCall(call),
        toolCall: call,
        grant: scope.grant,
        ...(argsError === undefined ? {} : { invalidArgs: true }),
      }),
    );
  }

  /** Runs the tool inside its span. The span name never holds a name the model made up. */
  private runTool(
    scope: RunScope,
    call: ToolCall,
    recordId: string,
  ): Promise<ToolResult | typeof TIMED_OUT> {
    const known = this.tools.list().some((tool) => tool.name === call.toolName);
    const spanName = known ? `tool.${call.toolName}` : UNKNOWN_TOOL_SPAN;
    const { envelope } = scope;
    return withSpan(
      this.tracer,
      spanName,
      { traceId: envelope.traceId, parent: scope.span },
      async (span) => {
        const stop = new AbortController();
        const ctx: ToolContext = {
          signal: AbortSignal.any([scope.signal, stop.signal]),
          trace: (name, run) =>
            withSpan(this.tracer, name, { traceId: envelope.traceId, parent: span }, () => run()),
          delegation: {
            policy: scope.policy,
            toolCallId: recordId,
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

/** What a Loop without a caller's selection matches toolsets on: its last user message. */
function lastUserText(context: readonly ModelMessage[]): string {
  return context.findLast((m) => m.role === "user")?.content ?? "";
}

/** Token counts for a Step the provider reported no usage for: chars/4 over what was sent and received. */
function estimateUsage(
  messages: readonly ModelMessage[],
  text: string,
  calls: readonly PendingCall[],
): ModelUsage {
  const output: ModelMessage = {
    role: "assistant",
    content: text,
    toolCalls: calls.map((c) => c.call),
  };
  return {
    inputTokens: estimateMessagesTokens(messages),
    outputTokens: estimateMessagesTokens([output]),
  };
}
