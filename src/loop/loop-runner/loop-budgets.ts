import type { IClock, Policy } from "@june/core";

import { type BudgetStop, BudgetTracker } from "../budget-tracker.ts";
import type { PriceTable } from "../price-table.ts";

const CLOSING_TEXT: Record<BudgetStop, string> = {
  budget_steps: "I stopped because I reached the step limit for one turn.",
  budget_tokens: "I stopped because I reached the token limit for one turn.",
  budget_cost: "I stopped because I reached the cost limit for one turn.",
  budget_time: "I stopped because I reached the time limit for one turn.",
};

/** Starts one Loop's budget tracking and words the closing message for a tripped budget. */
export class LoopBudgets {
  constructor(
    private readonly prices: PriceTable,
    private readonly clock: IClock,
  ) {}

  public start(policy: Policy): BudgetTracker {
    return new BudgetTracker(policy.budgets, this.prices, this.clock);
  }

  public closingText(stop: BudgetStop): string {
    return CLOSING_TEXT[stop];
  }
}
