import { type Envelope, type LoopEvent, METRIC, safeErrorText } from "@june/core";
import type { ActiveSpan } from "@june/obs";
import type { TurnExecution } from "@june/turn";

import type { TurnDeps } from "./deps.ts";
import { SAFE_MESSAGES, toFailure, type TurnFailure } from "./errors.ts";
import type { TurnEvent } from "./events.ts";
import { TurnFinalizer } from "./finalizer.ts";
import type { Prepared } from "./preparer.ts";
import { toTurnEvent } from "./turn-event.ts";

type DoneEvent = Extract<LoopEvent, { type: "done" }>;

/** Delivers one Turn as its event stream, then stores the reply. */
export class TurnStream {
  private readonly finalizer: TurnFinalizer;
  /** The Loop's `done`: the model, usage, stop reason and step count of the reply. */
  private done: DoneEvent | undefined;
  private failure: TurnFailure | undefined;

  constructor(
    private readonly deps: TurnDeps,
    private readonly envelope: Envelope,
    private readonly root: ActiveSpan,
    private readonly prepared: Prepared,
    private readonly execution: TurnExecution,
  ) {
    this.finalizer = new TurnFinalizer(deps, envelope, root);
  }

  public async *run(): AsyncGenerator<TurnEvent> {
    const startedAtMs = this.deps.clock.now().getTime();
    const log = this.deps.logger?.child({
      ...this.envelope,
      spanId: this.root.spanId,
    });
    log?.info("turn.start");
    try {
      for await (const output of this.execution.events) {
        if (output.type === "done") this.done = output;
        const event = toTurnEvent(this.envelope, output);
        if (event) yield event;
      }
    } catch (error) {
      this.failure = toFailure(error);
      this.root.setError(this.failure.code);
      log?.error("turn.failed", {
        code: this.failure.code,
        error: safeErrorText(error),
      });
    } finally {
      await this.conclude(startedAtMs);
    }
    log?.info("turn.end", {
      completed: this.execution.report().completed,
      steps: this.done?.steps ?? 0,
    });
    yield this.closingEvent();
  }

  /** Stores the reply when the user message was stored, else just ends the span; then records latency. */
  private async conclude(startedAtMs: number): Promise<void> {
    const report = this.execution.report();
    if (report.userMessage) {
      await this.finalizer.finish(
        {
          history: this.prepared.history,
          user: report.userMessage,
          summaryBudget: report.nextHistoryBudget,
        },
        { content: report.content, redactions: report.redactions, partial: !report.completed },
      );
    } else {
      this.root.end();
    }
    const outcome = this.failure ? "failed" : report.completed ? "completed" : "partial";
    this.deps.metrics?.histogram(
      METRIC.turnLatencyMs,
      this.deps.clock.now().getTime() - startedAtMs,
      { outcome },
    );
  }

  /** The last SSE event: `error` on failure, else `done`, marked cancelled when the Turn was cut short. */
  private closingEvent(): TurnEvent {
    if (this.failure) {
      const { code } = this.failure;
      return { event: "error", data: { code, message: SAFE_MESSAGES[code] } };
    }
    if (!this.execution.report().completed)
      return { event: "done", data: { partial: true, stopReason: "cancelled" } };
    return {
      event: "done",
      data: {
        model: this.done?.model ?? "",
        usage: this.done?.usage ?? { inputTokens: 0, outputTokens: 0 },
        partial: false,
        stopReason: this.done?.stopReason ?? "end",
        steps: this.done?.steps ?? 0,
      },
    };
  }
}
