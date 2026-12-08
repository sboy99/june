import { canonicalToolCall } from "@june/core";
import type {
  Envelope,
  GuardVerdict,
  IGuard,
  ILoopRunner,
  IModelGateway,
  ITraceSpan,
  ITracer,
  IToolRuntime,
  LoopEvent,
  ModelMessage,
  ModelUsage,
  Policy,
  StopReason,
  ToolCall,
  ToolResult,
  ToolVerdict,
} from "@june/core";
import { offeredTools } from "./offered-tools.ts";
import { wrapToolResult } from "./result-wrapper.ts";
import type { StoredForm } from "./stored-form.ts";

const STEP_LIMIT_TEXT = "I stopped because I reached the step limit for one turn.";
const NOT_AVAILABLE_TEXT = "This call needs an approval, which is not available yet. It was not run.";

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

interface CallOutcome {
  readonly events: readonly LoopEvent[];
  /** What goes back to the model: the raw result, wrapped as untrusted data. */
  readonly toolMessage: ModelMessage;
}

const addUsage = (a: ModelUsage, b: ModelUsage): ModelUsage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
});

/**
 * Runs the Steps of a Turn: stream the model, pass each tool call through Gate 2, run allowed
 * calls, return wrapped results, repeat until the model answers with no tool calls or the step
 * budget trips. Events carry the stored form of args and output, never the raw values.
 * Approvals and the token, cost and time budgets arrive in later tickets: an `ask` is not run.
 */
export class LoopRunner implements ILoopRunner {
  constructor(
    private readonly gateway: IModelGateway,
    private readonly tools: IToolRuntime,
    private readonly toolGate: IGuard,
    private readonly tracer: ITracer,
    private readonly stored: StoredForm,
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
          const result = await this.handleCall(envelope, pending, span);
          yield* result.events;
          messages.push(result.toolMessage);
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

  private async handleCall(envelope: Envelope, pending: PendingCall, parent: ITraceSpan): Promise<CallOutcome> {
    const { call, argsError } = pending;
    const verdict = await this.gate2(envelope, call, argsError, parent);
    const action = verdict.action === "allow" || verdict.action === "ask" ? verdict.action : "deny";
    const storedArgs = this.stored.args("redactedArgs" in verdict && verdict.redactedArgs ? verdict.redactedArgs : {});
    const callEvent: LoopEvent = {
      type: "tool_call",
      call: { ...call, args: storedArgs },
      verdict: action satisfies ToolVerdict,
    };

    const ran = action === "allow";
    const result = ran ? await this.runTool(envelope, call, parent) : this.refusal(action, verdict, argsError);
    const resultEvent: LoopEvent = {
      type: "tool_result",
      callId: call.callId,
      result: { ok: result.ok, output: this.stored.text(result.output) },
      ran,
    };
    return {
      events: [callEvent, resultEvent],
      toolMessage: { role: "tool", callId: call.callId, content: wrapToolResult(call.toolName, result.output) },
    };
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

  private refusal(action: ToolVerdict, verdict: GuardVerdict, argsError: string | undefined): ToolResult {
    if (argsError !== undefined) return { ok: false, output: `Invalid tool call: ${argsError}` };
    if (action === "ask") return { ok: false, output: NOT_AVAILABLE_TEXT };
    const reason = "reason" in verdict ? verdict.reason : "not allowed";
    return { ok: false, output: `Denied by policy: ${reason}. The call was not run.` };
  }
}
