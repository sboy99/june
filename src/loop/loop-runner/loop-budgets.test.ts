import { expect, test } from "bun:test";

import { fakeClock } from "@june/core";
import type { Policy } from "@june/core";

import { PriceTable } from "../price-table.ts";
import { LoopBudgets } from "./loop-budgets.ts";

const policy: Policy = {
  principal: "user",
  grant: [],
  budgets: { maxSteps: 1, maxTokens: 100, maxCostUsd: 1, maxWallMs: 1000, approvalTimeoutMs: 1 },
};
const budgets = new LoopBudgets(new PriceTable({}, () => {}), fakeClock(0));

test("start gives a tracker bound to the Policy's budgets", () => {
  const tracker = budgets.start(policy);

  tracker.recordStep();

  expect(tracker.exceeded()).toBe("budget_steps");
});

test("each tripped budget has its own closing text", () => {
  expect(budgets.closingText("budget_steps")).toContain("step limit");
  expect(budgets.closingText("budget_tokens")).toContain("token limit");
  expect(budgets.closingText("budget_cost")).toContain("cost limit");
  expect(budgets.closingText("budget_time")).toContain("time limit");
});
