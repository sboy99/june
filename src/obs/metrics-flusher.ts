import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

import type { IClock } from "@june/core";

import type { InMemoryMetrics } from "./in-memory-metrics.ts";

/** Appends the metrics to a JSONL file, one line per measurement with the time of the flush. Values are cumulative. */
export class MetricsFlusher {
  constructor(
    private readonly metrics: InMemoryMetrics,
    private readonly path: string,
    private readonly clock: IClock,
  ) {
    mkdirSync(dirname(path), { recursive: true });
  }

  public flush(): void {
    const at = this.clock.now().toISOString();
    const lines = this.metrics.snapshot().map((point) => `${JSON.stringify({ at, ...point })}\n`);
    if (lines.length > 0) appendFileSync(this.path, lines.join(""));
  }

  /**
   * Flushes every `intervalMs` and once more when the process exits. Returns a stop function that
   * cancels the timer and does a last flush. The timer does not keep the process alive.
   */
  public start(intervalMs: number): () => void {
    const timer = setInterval(() => this.flush(), intervalMs);
    timer.unref();
    const onExit = (): void => this.flush();
    process.once("exit", onExit);
    return () => {
      clearInterval(timer);
      process.off("exit", onExit);
      this.flush();
    };
  }
}
