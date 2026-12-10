import { expect, test } from "bun:test";

import { fakeClock } from "@june/core";

import { every } from "./every.ts";

test("runs at once, then at most once per interval", async () => {
  const clock = fakeClock(1_000);
  let runs = 0;
  const poll = every(100, async () => void (runs += 1), { clock });

  await poll();
  await poll();
  clock.advance(99);
  await poll();
  clock.advance(1);
  await poll();

  expect(runs).toBe(2);
});

test("firstAfterMs delays the first run", async () => {
  const clock = fakeClock(0);
  let runs = 0;
  const poll = every(100, async () => void (runs += 1), { firstAfterMs: 500, clock });

  await poll();
  clock.set(499);
  await poll();
  clock.set(500);
  await poll();

  expect(runs).toBe(1);
});
