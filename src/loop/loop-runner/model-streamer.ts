import { SPAN_ATTRIBUTE, SPAN_NAME, withSpanStream } from "@june/core";
import type {
  IModelGateway,
  ITracer,
  ITraceSpan,
  LoopEvent,
  ModelMessage,
  ModelUsage,
  ToolSpec,
} from "@june/core";

import { abandon, raceDeadline, TIMED_OUT } from "../deadline.ts";
import type { PendingCall, RunScope, StepOutcome } from "./types.ts";
import type { UsageEstimator } from "./usage-estimator.ts";

/** Streams one model call per Step, forwarding text as it arrives. */
export class ModelStreamer {
  constructor(
    private readonly gateway: Pick<IModelGateway, "stream">,
    private readonly tracer: ITracer,
    private readonly reserveTokens: number,
    private readonly usage: Pick<UsageEstimator, "estimate">,
  ) {}

  /** The outcome lands in `into`; none means the client left. */
  public stream(
    scope: RunScope,
    messages: readonly ModelMessage[],
    specs: readonly ToolSpec[],
    into: { outcome?: StepOutcome },
  ): AsyncGenerator<LoopEvent> {
    const options = { traceId: scope.envelope.traceId, parent: scope.span };
    return withSpanStream(this.tracer, SPAN_NAME.step, options, (stepSpan) =>
      this.consume(scope, messages, specs, stepSpan, into),
    );
  }

  private async *consume(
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
      maxTokens: this.reserveTokens,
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
    } catch (error) {
      // A provider throws when its request is aborted under it: a cancel, not a model failure.
      if (!scope.signal.aborted) throw error;
    } finally {
      // `for await` would do this for us; the manual loop needs it so the provider stream is released.
      if (timedOut || scope.signal.aborted) abandon(Promise.resolve(iterator.return?.(undefined)));
    }
    // How the trace view tells which of the Loop's calls this Step's model asked for.
    if (calls.length > 0) stepSpan.setAttribute(SPAN_ATTRIBUTE.stepToolCalls, calls.length);
    if (scope.signal.aborted) return;
    into.outcome = {
      text,
      calls,
      model,
      usage: usage ?? this.usage.estimate(messages, text, calls),
      timedOut,
    };
  }
}
