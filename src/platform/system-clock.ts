import type { IClock } from "@june/core";

/** The wall clock. */
export class SystemClock implements IClock {
  now(): Date {
    return new Date();
  }
}
