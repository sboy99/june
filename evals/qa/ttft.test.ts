import { expect, test } from "bun:test";

import { measureTtft, percentile, TTFT_P95_LIMIT_MS, TTFT_RUNS } from "./ttft.ts";

test("p95 of 1..20 is 19 (nearest rank)", () => {
  const values = Array.from({ length: 20 }, (_, i) => i + 1);
  expect(percentile(values, 95)).toBe(19);
});

test("percentile does not mutate its input and handles unsorted values", () => {
  const values = [5, 1, 3];
  expect(percentile(values, 100)).toBe(5);
  expect(values).toEqual([5, 1, 3]);
});

test("percentile of nothing throws", () => {
  expect(() => percentile([], 95)).toThrow();
});

test("measureTtft times each run until the first token", async () => {
  let now = 0;
  const durations = [100, 200, 300];
  let call = 0;
  const result = await measureTtft(
    async () => {
      now += durations[call++]!;
    },
    3,
    () => now,
  );
  expect(result.samplesMs).toEqual([100, 200, 300]);
  expect(result.p95Ms).toBe(300);
});

test("spec constants: 20 runs, 2 s limit", () => {
  expect(TTFT_RUNS).toBe(20);
  expect(TTFT_P95_LIMIT_MS).toBe(2000);
});
