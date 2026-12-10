import { expect, test } from "bun:test";

import { UsageEstimator } from "./usage-estimator.ts";

test("add sums input and output tokens separately", () => {
  const usage = new UsageEstimator().add(
    { inputTokens: 1, outputTokens: 2 },
    { inputTokens: 10, outputTokens: 20 },
  );

  expect(usage).toEqual({ inputTokens: 11, outputTokens: 22 });
});

test("estimate counts what was sent as input and the text as output", () => {
  const usage = new UsageEstimator().estimate([{ role: "user", content: "a".repeat(400) }], "", []);

  expect(usage.inputTokens).toBeGreaterThanOrEqual(100);
  expect(usage.outputTokens).toBeLessThan(usage.inputTokens);
});
