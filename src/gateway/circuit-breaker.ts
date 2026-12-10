import type { IClock } from "@june/core";

export type BreakerState = "closed" | "open" | "half_open";

export interface BreakerOptions {
  /** Consecutive failures before the first chunk that open the breaker. */
  readonly failureThreshold: number;
  /** How long it stays open before one probe call is let through. */
  readonly cooldownMs: number;
}

/** One model's breaker: closed, open after a run of failures, half-open with a single probe after the cooldown. */
export class CircuitBreaker {
  private state: BreakerState = "closed";
  private failures = 0;
  private openedAtMs = 0;
  private probeInFlight = false;

  constructor(
    private readonly options: BreakerOptions,
    private readonly clock: IClock,
    private readonly onTransition: (from: BreakerState, to: BreakerState) => void,
  ) {}

  /** True when a call may go to this model. In half-open state only one caller gets true until a verdict. */
  public tryAcquire(): boolean {
    if (this.state === "open") {
      if (this.clock.now().getTime() - this.openedAtMs < this.options.cooldownMs) return false;
      this.transition("half_open");
    }
    if (this.state === "half_open") {
      if (this.probeInFlight) return false;
      this.probeInFlight = true;
    }
    return true;
  }

  public recordSuccess(): void {
    this.failures = 0;
    this.probeInFlight = false;
    if (this.state !== "closed") this.transition("closed");
  }

  public recordFailure(): void {
    this.probeInFlight = false;
    if (this.state === "half_open") return this.open();
    this.failures += 1;
    if (this.state === "closed" && this.failures >= this.options.failureThreshold) this.open();
  }

  /** The call ended without a verdict (the client left): free the probe slot. */
  public release(): void {
    this.probeInFlight = false;
  }

  private open(): void {
    this.openedAtMs = this.clock.now().getTime();
    this.transition("open");
  }

  private transition(to: BreakerState): void {
    const from = this.state;
    this.state = to;
    this.onTransition(from, to);
  }
}
