import { METRIC } from "@june/core";
import type { IMetrics, LoopEvent, ModelMessage } from "@june/core";

import type { ContextCompactor } from "../context-compactor.ts";
import type { ModelStreamer } from "./model-streamer.ts";
import type { ToolCallRunner } from "./tool-call-runner.ts";
import type { ToolOffering } from "./tool-offering.ts";
import type {
  CallsEnd,
  Loads,
  PendingCall,
  Progress,
  RunScope,
  StepOutcome,
  StepResult,
  StepsEnd,
} from "./types.ts";
import type { UsageEstimator } from "./usage-estimator.ts";

/** What `StepRunner` composes. */
export interface StepRunnerParts {
  readonly offering: Pick<ToolOffering, "offer">;
  readonly streamer: Pick<ModelStreamer, "stream">;
  readonly calls: Pick<ToolCallRunner, "run">;
  readonly usage: Pick<UsageEstimator, "add">;
}

/** Runs the Steps of a Loop in order, until the model answers, a budget trips or the client leaves. */
export class StepRunner {
  constructor(
    private readonly parts: StepRunnerParts,
    private readonly compactor: Pick<ContextCompactor, "compact" | "overBy">,
    private readonly metrics: IMetrics | undefined,
  ) {}

  public async *runSteps(
    scope: RunScope,
    contextLength: number,
    start: Progress,
  ): AsyncGenerator<LoopEvent, StepsEnd> {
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
    const offer = this.parts.offering.offer(scope.policy, before.loads);
    const messages = this.compactor.compact(before.messages, contextLength, offer.tokens);
    const counted: Progress = { ...before, messages, steps: before.steps + 1 };
    // Nothing left to cut (the context before the Loop, or loaded tool definitions): stop rather than overflow the window.
    if (this.compactor.overBy(messages, offer.tokens) > 0)
      return { end: "budget_tokens", progress: counted };
    const step: { outcome?: StepOutcome } = {};
    yield* this.parts.streamer.stream(scope, messages, offer.specs, step);
    const { outcome } = step;
    if (outcome === undefined) return { end: "aborted", progress: counted };
    const progress: Progress = {
      ...counted,
      usage: this.parts.usage.add(counted.usage, outcome.usage),
      model: outcome.model || counted.model,
    };
    const stepCost = scope.budget.recordUsage(outcome.model, outcome.usage);
    if (stepCost > 0)
      this.metrics?.counter(METRIC.modelCostUsd, { model: outcome.model }, stepCost);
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
      const end = yield* this.parts.calls.run(scope, pending, costUsd, loads);
      if (typeof end === "string") return { end, messages, loads };
      loads = end.loads;
      messages = [...messages, end.message];
    }
    return { end: "next", messages, loads };
  }
}
