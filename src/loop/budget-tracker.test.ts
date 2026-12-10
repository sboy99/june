import { expect, test } from "bun:test";

import { type Budgets, fakeClock } from "@june/core";

import { BudgetTracker } from "./budget-tracker.ts";
import { PriceTable } from "./price-table.ts";

const BUDGETS: Budgets = {
  maxSteps: 3,
  maxTokens: 100,
  maxCostUsd: 0.01,
  maxWallMs: 1000,
  approvalTimeoutMs: 1,
};
const PRICES = new PriceTable({ m: { inputPerMillion: 1, outputPerMillion: 2 } }, () => {});

function tracker(budgets: Partial<Budgets> = {}) {
  const clock = fakeClock(0);
  return { clock, budget: new BudgetTracker({ ...BUDGETS, ...budgets }, PRICES, clock) };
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
  clock.set(999);
  expect(budget.exceeded()).toBeUndefined();
  clock.set(1000);
  expect(budget.exceeded()).toBe("budget_time");
});

test("time spent in pausedDuring does not count against wall-clock", async () => {
  const { budget, clock } = tracker();
  clock.set(400);
  await budget.pausedDuring(async () => {
    clock.set(5000);
  });
  expect(budget.elapsedMs).toBe(400);
  clock.set(5500);
  expect(budget.elapsedMs).toBe(900);
  expect(budget.exceeded()).toBeUndefined();
});

test("pausedDuring resumes the clock even when the wait throws", async () => {
  const { budget, clock } = tracker();
  await budget
    .pausedDuring(async () => {
      clock.set(3000);
      throw new Error("boom");
    })
    .catch(() => {});
  clock.set(3100);
  expect(budget.elapsedMs).toBe(100);
});

test("a child gets at most half of what is left, never more than its own caps", () => {
  const { budget } = tracker({ maxSteps: 10, maxTokens: 1000, maxCostUsd: 1, maxWallMs: 1000 });
  budget.recordStep();
  budget.recordStep();
  budget.recordUsage("m", { inputTokens: 100, outputTokens: 100 });
  const cap: Budgets = {
    maxSteps: 100,
    maxTokens: 100_000,
    maxCostUsd: 100,
    maxWallMs: 100_000,
    approvalTimeoutMs: 7,
  };
  const child = budget.childBudgets(cap);
  expect(child.maxSteps).toBe(4);
  expect(child.maxTokens).toBe(400);
  expect(child.maxCostUsd).toBeCloseTo(0.5, 3);
  expect(child.maxWallMs).toBe(500);
  expect(child.approvalTimeoutMs).toBe(7);
  expect(budget.childBudgets({ ...cap, maxTokens: 50 }).maxTokens).toBe(50);
});

test("a child's spend is charged to the parent's totals", () => {
  const { budget } = tracker({ maxTokens: 100, maxCostUsd: 100 });
  budget.charge({ tokens: 100, costUsd: 0.25 });
  expect(budget.costUsd).toBeCloseTo(0.25, 10);
  expect(budget.exceeded()).toBe("budget_tokens");
});
