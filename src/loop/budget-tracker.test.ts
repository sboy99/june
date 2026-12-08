import { expect, test } from "bun:test";
import type { Budgets } from "@june/core";
import { BudgetTracker } from "./budget-tracker.ts";
import { PriceTable } from "./price-table.ts";

const BUDGETS: Budgets = { maxSteps: 3, maxTokens: 100, maxCostUsd: 0.01, maxWallMs: 1000, approvalTimeoutMs: 1 };
const PRICES = new PriceTable({ m: { inputPerMillion: 1, outputPerMillion: 2 } }, () => {});

function tracker(budgets: Partial<Budgets> = {}) {
  const clock = { now: 0 };
  return { clock, budget: new BudgetTracker({ ...BUDGETS, ...budgets }, PRICES, () => clock.now) };
}

test("nothing is exceeded before any work", () => {
  expect(tracker().budget.exceeded()).toBeUndefined();
});

test("steps stop the Loop once the cap is reached", () => {
  const { budget } = tracker();
  budget.recordStep();
  budget.recordStep();
  expect(budget.exceeded()).toBeUndefined();
  budget.recordStep();
  expect(budget.exceeded()).toBe("budget_steps");
});

test("tokens stop the Loop and sum input and output", () => {
  const { budget } = tracker({ maxCostUsd: 100 });
  budget.recordUsage("m", { inputTokens: 60, outputTokens: 39 });
  expect(budget.exceeded()).toBeUndefined();
  budget.recordUsage("m", { inputTokens: 1, outputTokens: 0 });
  expect(budget.exceeded()).toBe("budget_tokens");
});

test("cost comes from the price table and stops the Loop", () => {
  const { budget } = tracker({ maxTokens: 1_000_000 });
  // 5000 in at 1/M plus 2500 out at 2/M
  const step = budget.recordUsage("m", { inputTokens: 5000, outputTokens: 2500 });
  expect(step).toBeCloseTo(0.01, 10);
  expect(budget.costUsd).toBeCloseTo(0.01, 10);
  expect(budget.exceeded()).toBe("budget_cost");
});

test("wall-clock stops the Loop", () => {
  const { budget, clock } = tracker();
  clock.now = 999;
  expect(budget.exceeded()).toBeUndefined();
  clock.now = 1000;
  expect(budget.exceeded()).toBe("budget_time");
});

test("time spent in pausedDuring does not count against wall-clock", async () => {
  const { budget, clock } = tracker();
  clock.now = 400;
  await budget.pausedDuring(async () => {
    clock.now = 5000;
  });
  expect(budget.elapsedMs).toBe(400);
  clock.now = 5500;
  expect(budget.elapsedMs).toBe(900);
  expect(budget.exceeded()).toBeUndefined();
});

test("pausedDuring resumes the clock even when the wait throws", async () => {
  const { budget, clock } = tracker();
  await budget
    .pausedDuring(async () => {
      clock.now = 3000;
      throw new Error("boom");
    })
    .catch(() => {});
  clock.now = 3100;
  expect(budget.elapsedMs).toBe(100);
});
