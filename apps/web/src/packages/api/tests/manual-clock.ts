import type { FakeClock } from "../fake.ts";

/** A clock that never waits: sleeping only moves its time forward. */
export function manualClock(start = Date.parse("2026-01-02T12:00:00.000Z")): FakeClock {
  let now = start;
  return {
    now: () => now,
    sleep: async (ms) => {
      now += ms;
    },
  };
}
