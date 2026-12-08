import { canonicalToolCall } from "@june/core";
import type {
  ApprovalDecision,
  Envelope,
  GuardVerdict,
  IApprovalPause,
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
import { offeredTools } from "./offered-tools.ts";
import { wrapToolResult } from "./result-wrapper.ts";
import type { StoredForm } from "./stored-form.ts";

const STEP_LIMIT_TEXT = "I stopped because I reached the step limit for one turn.";
const DENIED_BY_USER_TEXT = "The user denied this call, or did not answer in time. It was not run.";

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

const addUsage = (a: ModelUsage, b: ModelUsage): ModelUsage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
});

/**
 * Runs the Steps of a Turn: stream the model, pass each tool call through Gate 2, run allowed
 * calls, return wrapped results, repeat until the model answers with no tool calls or the step
 * budget trips. Events carry the stored form of args and output, never the raw values.
 * An `ask` verdict pauses the Loop on an Approval: `approval_requested` goes out, the Loop waits
 * (`awaitApproval` is the one place it blocks), then `approval_decided` goes out and the call runs
 * only if it was approved. The token, cost and time budgets arrive in a later ticket.
 */
export class LoopRunner implements ILoopRunner {
  constructor(
    private readonly gateway: IModelGateway,
    private readonly tools: IToolRuntime,
    private readonly toolGate: IGuard,
    private readonly tracer: ITracer,
    private readonly stored: StoredForm,
    private readonly approvals: IApprovalPause,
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
    const messages: ModelMessage[] = [...context];
    let usage: ModelUsage = { inputTokens: 0, outputTokens: 0 };
    let model = "";
    let steps = 0;
    let stopReason: StopReason = "budget_steps";
    try {
      while (steps < policy.budgets.maxSteps) {
        if (signal.aborted) return;
        steps += 1;
        const step: { outcome?: StepOutcome } = {};
        yield* this.streamStep(envelope, messages, specs, signal, span, step);
        const outcome = step.outcome;
        if (outcome === undefined) return;
        usage = addUsage(usage, outcome.usage);
        model = outcome.model || model;
        if (outcome.calls.length === 0) {
          stopReason = "end";
          break;
        }
        messages.push({ role: "assistant", content: outcome.text, toolCalls: outcome.calls.map((c) => c.call) });
        for (const pending of outcome.calls) {
          const toolMessage = yield* this.handleCall(envelope, pending, policy, signal, span);
          if (toolMessage === undefined) return;
          messages.push(toolMessage);
        }
      }
      if (stopReason === "budget_steps") yield { type: "delta", text: STEP_LIMIT_TEXT };
      yield { type: "done", stopReason, steps, model, usage };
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
      let usage: ModelUsage = { inputTokens: 0, outputTokens: 0 };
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
      if (!signal.aborted) into.outcome = { text, calls, model, usage };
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
    policy: Policy,
    signal: AbortSignal,
    parent: ITraceSpan,
  ): AsyncGenerator<LoopEvent, ModelMessage | undefined> {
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
      const decision = yield* this.askApproval(envelope, call, storedArgs, { recordId, policy, signal, parent });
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
    };
    return { role: "tool", callId: call.callId, content: wrapToolResult(call.toolName, result.output) };
  }

  /** Opens an Approval, tells the client, waits for the decision, tells the client the wait is over. */
  private async *askApproval(
    envelope: Envelope,
    call: ToolCall,
    storedArgs: ToolArgs,
    ctx: { recordId: string; policy: Policy; signal: AbortSignal; parent: ITraceSpan },
  ): AsyncGenerator<LoopEvent, ApprovalDecision> {
    const pending = await this.approvals.open(envelope, call, {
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
    const decision = await this.awaitApproval(envelope, pending, ctx.parent);
    yield { type: "approval_decided", approvalId: pending.approvalId, callId: call.callId, decision };
    return decision;
  }

  /** The only place the Loop blocks on a person. Wall-clock budgets must not count the time spent here. */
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
