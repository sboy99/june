import { expect, test } from "bun:test";

import { fakeClock } from "@june/core";

import { startTracePrune } from "./trace-prune.ts";

const DAY_MS = 24 * 60 * 60_000;

test("prunes spans older than 30 days at once and again each day, until stopped", async () => {
  const cuts: number[] = [];
  const traces = { prune: async (beforeMs: number) => cuts.push(beforeMs) };
  const clock = fakeClock(100 * DAY_MS);

  const stop = startTracePrune(traces, clock, () => {}, 5);
  await Bun.sleep(20);
  stop();
  const count = cuts.length;
  await Bun.sleep(20);

  expect(cuts[0]).toBe(70 * DAY_MS);
  expect(count).toBeGreaterThan(1);
  expect(cuts).toHaveLength(count);
});
