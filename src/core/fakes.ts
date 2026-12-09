import type { IClock, IIdGenerator } from "./clock.ts";

/** A clock tests move by hand. `start` is epoch ms or an ISO string. */
export class FakeClock implements IClock {
  private current: number;

  constructor(start: number | string = 0) {
    this.current = typeof start === "string" ? Date.parse(start) : start;
  }

  now(): Date {
    return new Date(this.current);
  }

  /** Epoch ms, for tests that compare numbers. */
  get ms(): number {
    return this.current;
  }

  set(epochMs: number): void {
    this.current = epochMs;
  }

  advance(ms: number): void {
    this.current += ms;
  }
}

/** Ids that count up: `id-1`, `id-2`. Trace ids count up as 32 hex characters. */
export class FakeIdGenerator implements IIdGenerator {
  private counter = 0;
  private traceCounter = 0;

  constructor(private readonly prefix = "id") {}

  next(): string {
    this.counter += 1;
    return `${this.prefix}-${this.counter}`;
  }

  nextTraceId(): string {
    this.traceCounter += 1;
    return this.traceCounter.toString(16).padStart(32, "0");
  }
}
