import { expect, test } from "bun:test";
import { every } from "./every.ts";

test("runs at once, then at most once per interval", async () => {
  let now = 1_000;
  let runs = 0;
  const poll = every(100, async () => void (runs += 1), { clock: () => now });

  await poll();
  await poll();
  now += 99;
  await poll();
  now += 1;
  await poll();

  expect(runs).toBe(2);
});

test("firstAfterMs delays the first run", async () => {
  let now = 0;
  let runs = 0;
  const poll = every(100, async () => void (runs += 1), { firstAfterMs: 500, clock: () => now });

  await poll();
  now = 499;
  await poll();
  now = 500;
  await poll();

  expect(runs).toBe(1);
});
