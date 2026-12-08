import { canonicalToolCall, sha256Hex } from "@june/core";
import type {
  ApprovalDecision,
  Envelope,
  GuardVerdict,
  IApprovalPause,
  IAuditLog,
  IGuard,
  ILoopRunner,
  IModelGateway,
  ITraceSpan,
  ITracer,
  IToolRuntime,
  LoopEvent,
  ModelMessage,
  ModelUsage,
  PendingApproval,
  Policy,
  StopReason,
  ToolArgs,
  ToolCall,
  ToolResult,
  ToolVerdict,
} from "@june/core";
import { BudgetTracker, type BudgetStop } from "./budget-tracker.ts";
import type { ContextCompactor } from "./context-compactor.ts";
import { estimateMessagesTokens } from "./estimate-messages.ts";
import { offeredTools } from "./offered-tools.ts";
import type { PriceTable } from "./price-table.ts";
import { wrapToolResult } from "./result-wrapper.ts";
import type { StoredForm } from "./stored-form.ts";

const DENIED_BY_USER_TEXT = "The user denied this call, or did not answer in time. It was not run.";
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
}

/** What a Loop needs beyond its collaborators for budgets, compaction, Approvals and the audit trail. */
export interface LoopSupport {
  readonly audit: IAuditLog;
  /** Pauses the Loop on an `ask` verdict until a person answers. */
  readonly approvals: IApprovalPause;
  readonly prices: PriceTable;
  readonly compactor: ContextCompactor;
  /** Clock for the wall-clock budget; tests inject one. */
  readonly now?: () => number;
}

/** Per-call facts `handleCall` needs from the running Loop. */
interface CallContext {
  /** Wall-clock and cost tracking. An Approval wait must run inside `budget.pausedDuring`. */
  readonly budget: BudgetTracker;
  /** This call's share of its Step's model cost, in USD. */
  readonly costUsd: number;
  readonly policy: Policy;
  readonly signal: AbortSignal;
}

const addUsage = (a: ModelUsage, b: ModelUsage): ModelUsage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
});

/**
 * Runs the Steps of a Turn: stream the model, pass each tool call through Gate 2, run allowed
 * calls, return wrapped results, repeat until the model answers with no tool calls or the step
 * budget trips (steps, tokens, cost or wall-clock; see `BudgetTracker`). Events carry the stored
 * form of args and output, never the raw values. An `ask` verdict pauses the Loop on an Approval:
 * `approval_requested` goes out, the Loop waits (`awaitApproval` is the one place it blocks, inside
 * `budget.pausedDuring`), then `approval_decided` goes out and the call runs only if approved.
 */
export class LoopRunner implements ILoopRunner {
  constructor(
    private readonly gateway: IModelGateway,
    private readonly tools: IToolRuntime,
    private readonly toolGate: IGuard,
    private readonly tracer: ITracer,
    private readonly stored: StoredForm,
    private readonly support: LoopSupport,
  ) {}

  async *run(
    envelope: Envelope,
    context: readonly ModelMessage[],
    policy: Policy,
    signal: AbortSignal,
    parentSpan?: ITraceSpan,
  ): AsyncGenerator<LoopEvent> {
    const span = this.tracer.startSpan("loop", { traceId: envelope.traceId, ...(parentSpan ? { parent: parentSpan } : {}) });
    const specs = offeredTools(policy, this.tools.list());
    const budget = new BudgetTracker(policy.budgets, this.support.prices, this.support.now);
    let messages: readonly ModelMessage[] = context;
    let usage: ModelUsage = { inputTokens: 0, outputTokens: 0 };
    let model = "";
    let steps = 0;
    let stopReason: StopReason | undefined;
    try {
      while (stopReason === undefined) {
        if (signal.aborted) return;
        stopReason = budget.exceeded();
        if (stopReason !== undefined) break;
        budget.recordStep();
        steps += 1;
        messages = this.support.compactor.compact(messages, context.length);
        const step: { outcome?: StepOutcome } = {};
        yield* this.streamStep(envelope, messages, specs, signal, span, step);
        const outcome = step.outcome;
        if (outcome === undefined) return;
        usage = addUsage(usage, outcome.usage);
        model = outcome.model || model;
        const stepCost = budget.recordUsage(outcome.model, outcome.usage);
        if (outcome.calls.length === 0) {
          stopReason = "end";
          break;
        }
        stopReason = budget.exceeded();
        if (stopReason !== undefined && stopReason !== "budget_steps") break;
        stopReason = undefined;
        const costUsd = stepCost / outcome.calls.length;
        const next: ModelMessage[] = [
          ...messages,
          { role: "assistant", content: outcome.text, toolCalls: outcome.calls.map((c) => c.call) },
        ];
        for (const pending of outcome.calls) {
          const toolMessage = yield* this.handleCall(envelope, pending, span, { budget, costUsd, policy, signal });
          if (toolMessage === undefined) return;
          next.push(toolMessage);
        }
        messages = next;
      }
      if (stopReason !== "end") yield { type: "delta", text: CLOSING_TEXT[stopReason] };
      await this.auditStop(envelope, stopReason);
      yield { type: "done", stopReason, steps, model, usage, costUsd: budget.costUsd };
    } catch (error) {
      span.setError(error instanceof Error ? error.name : "UnknownError");
      throw error;
    } finally {
      span.end();
    }
  }

  /** Streams one model call, forwarding text as it arrives. The outcome lands in `into`. */
  private async *streamStep(
    envelope: Envelope,
    messages: readonly ModelMessage[],
    specs: ReturnType<typeof offeredTools>,
    signal: AbortSignal,
    parent: ITraceSpan,
    into: { outcome?: StepOutcome },
  ): AsyncGenerator<LoopEvent> {
    const stepSpan = this.tracer.startSpan("step", { traceId: envelope.traceId, parent });
    try {
      let text = "";
      let model = "";
      let usage: ModelUsage | undefined;
      const calls: PendingCall[] = [];
      const request = {
        envelope,
        messages,
        signal,
        parentSpan: stepSpan,
        ...(specs.length > 0 ? { tools: specs } : {}),
      };
      for await (const chunk of this.gateway.stream(request, "main")) {
        if (chunk.type === "delta") {
          text += chunk.text;
          yield { type: "delta", text: chunk.text };
        } else if (chunk.type === "tool_call") {
          const { callId, toolName, args, argsError } = chunk;
          calls.push({ call: { callId, toolName, args }, argsError });
        } else {
          model = chunk.model;
          usage = chunk.usage;
        }
      }
      if (signal.aborted) return;
      const reported = usage ?? estimateUsage(messages, text, calls);
      into.outcome = { text, calls, model, usage: reported };
    } catch (error) {
      stepSpan.setError(error instanceof Error ? error.name : "UnknownError");
      throw error;
    } finally {
      stepSpan.end();
    }
  }

  /** Yields the call's events as they happen. Returns the tool message, or undefined when the Turn was aborted mid-call. */
  private async *handleCall(
    envelope: Envelope,
    pending: PendingCall,
    parent: ITraceSpan,
    ctx: CallContext,
  ): AsyncGenerator<LoopEvent, ModelMessage | undefined> {
    const { costUsd, signal } = ctx;
    const { call, argsError } = pending;
    const verdict = await this.gate2(envelope, call, argsError, parent);
    const action = verdict.action === "allow" || verdict.action === "ask" ? verdict.action : "deny";
    const storedArgs = this.stored.args("redactedArgs" in verdict && verdict.redactedArgs ? verdict.redactedArgs : {});
    const recordId = crypto.randomUUID();
    yield {
      type: "tool_call",
      call: { ...call, args: storedArgs },
      verdict: action satisfies ToolVerdict,
      recordId,
    };

    let ran = action === "allow";
    let result: ToolResult | undefined;
    if (action === "ask") {
      const decision = yield* this.askApproval(envelope, call, storedArgs, { ...ctx, recordId, parent });
      if (signal.aborted) return undefined;
      ran = decision === "approved";
      if (!ran) result = { ok: false, output: DENIED_BY_USER_TEXT };
    }
    result ??= ran ? await this.runTool(envelope, call, parent) : this.refusal(verdict, argsError);
    yield {
      type: "tool_result",
      callId: call.callId,
      result: { ok: result.ok, output: this.stored.text(result.output) },
      ran,
      costUsd,
    };
    return { role: "tool", callId: call.callId, content: wrapToolResult(call.toolName, result.output) };
  }

  /** Opens an Approval, tells the client, waits for the decision, tells the client the wait is over. */
  private async *askApproval(
    envelope: Envelope,
    call: ToolCall,
    storedArgs: ToolArgs,
    ctx: CallContext & { recordId: string; parent: ITraceSpan },
  ): AsyncGenerator<LoopEvent, ApprovalDecision> {
    const pending = await this.support.approvals.open(envelope, call, {
      toolCallId: ctx.recordId,
      timeoutMs: ctx.policy.budgets.approvalTimeoutMs,
      signal: ctx.signal,
    });
    yield {
      type: "approval_requested",
      approvalId: pending.approvalId,
      callId: call.callId,
      toolName: call.toolName,
      args: storedArgs,
    };
    const decision = await ctx.budget.pausedDuring(() => this.awaitApproval(envelope, pending, ctx.parent));
    yield { type: "approval_decided", approvalId: pending.approvalId, callId: call.callId, decision };
    return decision;
  }

  /** The only place the Loop blocks on a person; callers wrap it in `budget.pausedDuring`. */
  private async awaitApproval(
    envelope: Envelope,
    pending: PendingApproval,
    parent: ITraceSpan,
  ): Promise<ApprovalDecision> {
    const span = this.tracer.startSpan("approval.wait", { traceId: envelope.traceId, parent });
    try {
      return await pending.decision;
    } finally {
      span.end();
    }
  }

  /** The audit row stores a hash only; the Stop reason is a small enum, so it can be checked against `sha256Hex(reason)`. */
  private async auditStop(envelope: Envelope, stopReason: StopReason): Promise<void> {
    await this.support.audit.append({
      envelope,
      action: "loop.stopped",
      payloadHash: await sha256Hex(stopReason),
      occurredAt: new Date().toISOString(),
    });
  }

  private async gate2(
    envelope: Envelope,
    call: ToolCall,
    argsError: string | undefined,
    parent: ITraceSpan,
  ): Promise<GuardVerdict> {
    // An invalid call never reaches Gate 2 or a tool: the model gets a failed result.
    if (argsError !== undefined) return { action: "deny", reason: "invalid tool call" };
    const span = this.tracer.startSpan("gate2", { traceId: envelope.traceId, parent });
    try {
      return await this.toolGate.check({ gate: 2, envelope, content: canonicalToolCall(call), toolCall: call });
    } finally {
      span.end();
    }
  }

  private async runTool(envelope: Envelope, call: ToolCall, parent: ITraceSpan): Promise<ToolResult> {
    const span = this.tracer.startSpan(`tool.${call.toolName}`, { traceId: envelope.traceId, parent });
    try {
      const result = await this.tools.run(call, envelope);
      if (!result.ok) span.setError("tool failed");
      return result;
    } finally {
      span.end();
    }
  }

  private refusal(verdict: GuardVerdict, argsError: string | undefined): ToolResult {
    if (argsError !== undefined) return { ok: false, output: `Invalid tool call: ${argsError}` };
    const reason = "reason" in verdict ? verdict.reason : "not allowed";
    return { ok: false, output: `Denied by policy: ${reason}. The call was not run.` };
  }
}

/** Token counts for a Step the provider reported no usage for: chars/4 over what was sent and received. */
function estimateUsage(messages: readonly ModelMessage[], text: string, calls: readonly PendingCall[]): ModelUsage {
  const output: ModelMessage = { role: "assistant", content: text, toolCalls: calls.map((c) => c.call) };
  return { inputTokens: estimateMessagesTokens(messages), outputTokens: estimateMessagesTokens([output]) };
}
