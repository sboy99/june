import type { IClock } from "@june/core/index";

/** The wall clock. */
export class SystemClock implements IClock {
  now(): Date {
    return new Date();
  }
}
