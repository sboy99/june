import { ALL_TOOLS, SPAN_ATTRIBUTE, SPAN_NAME, withSpanStream } from "@june/core";
import type {
  Envelope,
  IGuard,
  ILoopRunner,
  IModelGateway,
  IToolMatcher,
  IToolOffer,
  IToolRuntime,
  ITracer,
  ITraceSpan,
  LoopEvent,
  ModelMessage,
  Policy,
  ToolQuery,
  ToolSelection,
  ToolSpec,
} from "@june/core";

import type { StoredForm } from "../stored-form.ts";
import { withLoadRule } from "../tools-load.ts";
import type { SelectScope } from "../toolset-selector.ts";
import { createLoopParts, type LoopParts } from "./loop-parts.ts";
import type { LoopSupport, Progress, RunScope } from "./types.ts";

/**
 * Runs the Steps of a Turn: stream the model, pass each tool call through Gate 2, run allowed
 * calls, return wrapped results, repeat until the model answers with no tool calls or a budget
 * trips (steps, tokens, cost or wall-clock; see `BudgetTracker`). The wall-clock budget is enforced
 * while the model streams and while a tool runs, not only between Steps. Events carry the stored
 * form of the tool name, call id, args and output, never the raw values. An `ask` verdict pauses
 * the Loop on an Approval: `approval_requested` goes out, the Loop waits (`ApprovalGate` is the one
 * place it blocks, inside `budget.pausedDuring`), then `approval_decided` goes out and the call runs
 * only if approved. A failure inside the Loop's own machinery is a `LoopFailure`.
 *
 * This class only coordinates: Steps, tool calls, Approvals, budgets, the tool offer and the usage
 * estimate each live in their own file.
 */
export class LoopRunner implements ILoopRunner, IToolOffer, IToolMatcher {
  private readonly parts: LoopParts;

  constructor(
    gateway: IModelGateway,
    tools: IToolRuntime,
    toolGate: IGuard,
    private readonly tracer: ITracer,
    stored: StoredForm,
    support: LoopSupport,
    parts?: LoopParts,
  ) {
    this.parts = parts ?? createLoopParts({ gateway, tools, toolGate, tracer, stored, support });
  }

  public run(
    envelope: Envelope,
    context: readonly ModelMessage[],
    policy: Policy,
    signal: AbortSignal,
    parentSpan?: ITraceSpan,
    selection?: ToolSelection,
  ): AsyncGenerator<LoopEvent> {
    const options = { traceId: envelope.traceId, ...(parentSpan ? { parent: parentSpan } : {}) };
    return withSpanStream(this.tracer, SPAN_NAME.loop, options, (span) =>
      this.runSelected({ envelope, policy, signal, span }, context, selection),
    );
  }

  /** The specs a Loop's first Step offers: later Steps change only through `tools.load`. */
  public offeredSpecs(policy: Policy, selection: ToolSelection = ALL_TOOLS): readonly ToolSpec[] {
    return this.parts.offering.offer(policy, { selection, count: 0 }).specs;
  }

  /** Tool matching for every Loop (Turns, Runs, sub-agents): the `ToolsetSelector`, or every granted tool without one. */
  public select(policy: Policy, query: ToolQuery, scope: SelectScope): Promise<ToolSelection> {
    return this.parts.offering.select(policy, query, scope);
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
    const budget = this.parts.budgets.start(base.policy);
    yield* this.runLoop(
      { ...base, budget, grant: withLoadRule(base.policy.grant) },
      context,
      selection,
    );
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
    const { stop: stopReason, progress } = yield* this.parts.steps.runSteps(
      scope,
      context.length,
      start,
    );
    scope.span.setAttribute(SPAN_ATTRIBUTE.loopStopReason, stopReason);
    if (stopReason === "aborted") return;
    if (stopReason !== "end")
      yield { type: "delta", text: this.parts.budgets.closingText(stopReason) };
    await this.parts.auditor.record(scope.envelope, stopReason);
    yield {
      type: "done",
      stopReason,
      steps: progress.steps,
      model: progress.model,
      usage: progress.usage,
      costUsd: scope.budget.costUsd,
    };
  }
}

/** What a Loop without a caller's selection matches toolsets on: its last user message. */
function lastUserText(context: readonly ModelMessage[]): string {
  return context.findLast((m) => m.role === "user")?.content ?? "";
}
