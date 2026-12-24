import { safeErrorText } from "@june/core";

import { readTraceSteps } from "../../traces";
import type { TurnDeps } from "./deps.ts";
import type { TurnEvent } from "./events.ts";

/** The steps of one Turn's trace that changed since they were last taken, as `trace_step` events. */
class TraceFeed {
  private stale = true;
  private wake = Promise.withResolvers<void>();
  /** Step id -> the step as it was last sent. */
  private sent: ReadonlyMap<string, string> = new Map();
  private readonly stop: () => void;

  constructor(
    private readonly deps: TurnDeps,
    private readonly traceId: string,
  ) {
    this.stop = deps.tracer.watch(traceId, () => this.touch());
  }

  public get isStale(): boolean {
    return this.stale;
  }

  /** Resolves once there may be something to take. */
  public get changed(): Promise<void> {
    return this.wake.promise;
  }

  /** Says a step may read differently now, as when its stored content arrives. */
  public touch(): void {
    this.stale = true;
    this.wake.resolve();
  }

  public async take(): Promise<readonly TurnEvent[]> {
    if (!this.stale) return [];
    this.stale = false;
    this.wake = Promise.withResolvers();
    const changed = (await this.read()).filter(
      (traceStep) => this.sent.get(traceStep.id) !== JSON.stringify(traceStep),
    );
    this.sent = new Map([
      ...this.sent,
      ...changed.map((traceStep) => [traceStep.id, JSON.stringify(traceStep)] as const),
    ]);
    return changed.map((traceStep) => ({
      event: "trace_step",
      data: { traceId: this.traceId, step: traceStep },
    }));
  }

  public close(): void {
    this.stop();
  }

  /** A trace that cannot be read costs the view its steps, never the Turn. */
  private async read() {
    try {
      return (await readTraceSteps(this.deps, this.traceId)) ?? [];
    } catch (error) {
      this.deps.logger?.warn("trace.stream_failed", { error: safeErrorText(error) });
      return [];
    }
  }
}

/**
 * A Turn's events with its trace steps among them, from `meta` on: each as its span starts, even
 * while the Turn waits on the model, a tool or an ask, and all as stored before the Turn's last
 * event.
 */
export async function* withTraceSteps(
  deps: TurnDeps,
  traceId: string,
  events: AsyncGenerator<TurnEvent>,
): AsyncGenerator<TurnEvent> {
  const feed = new TraceFeed(deps, traceId);
  const pull = () => {
    const next = events.next();
    // Awaited below, but maybe not before it rejects.
    next.catch(() => {});
    return next;
  };
  let begun = false;
  try {
    let next = pull();
    for (;;) {
      if (begun && feed.isStale) yield* await feed.take();
      const result = await (begun ? Promise.race([next, feed.changed]) : next);
      if (!result) continue;
      if (result.done) return;
      const { event } = result.value;
      if (begun && (event === "done" || event === "error")) {
        feed.touch();
        yield* await feed.take();
      }
      yield result.value;
      if (event === "meta") begun = true;
      // The call's outcome is stored by now, which its step shows.
      if (event === "tool_result") feed.touch();
      next = pull();
    }
  } finally {
    feed.close();
    await events.return(undefined);
  }
}
