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

/**
 * A `manualClock` whose sleeps end on a later macrotask, so a test reading a Turn keeps up with it
 * and can act between two of its events.
 */
export function steppingClock(): FakeClock {
  const clock = manualClock();
  return {
    now: clock.now,
    sleep: async (ms) => {
      await clock.sleep(ms);
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}
