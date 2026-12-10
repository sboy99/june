import { ModelError } from "@june/errors";

/** Marker `expired` resolves to, so a race can tell the deadline from a chunk. */
export const DEADLINE_HIT = Symbol("deadline-hit");

/** The overall time limit of one gateway call, combined with the caller's signal. */
export class CallDeadline {
  readonly signal: AbortSignal;
  /** Resolves when the deadline passes; never resolves when there is none. */
  readonly expired: Promise<typeof DEADLINE_HIT>;
  private hit = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(deadlineMs: number | undefined, callerSignal: AbortSignal | undefined) {
    const controller = new AbortController();
    this.signal = callerSignal
      ? AbortSignal.any([callerSignal, controller.signal])
      : controller.signal;
    this.expired = new Promise((resolve) => {
      if (deadlineMs === undefined) return;
      this.timer = setTimeout(() => {
        this.hit = true;
        controller.abort();
        resolve(DEADLINE_HIT);
      }, deadlineMs);
    });
  }

  public get hasExpired(): boolean {
    return this.hit;
  }

  public error(): ModelError {
    return new ModelError("Model call exceeded its deadline", { retryable: true });
  }

  public clear(): void {
    clearTimeout(this.timer);
  }
}
