import type { Budgets, ChildSpend, IClock, ModelUsage, StopReason } from "@june/core";

import type { PriceTable } from "./price-table.ts";

/** A reason the Loop must stop, or `end` is never returned: a tracker only reports budgets. */
export type BudgetStop = Exclude<StopReason, "end">;

/**
 * Counts one Loop's steps, tokens, cost and wall-clock against its Policy budgets.
 * Wall-clock stops while `pausedDuring` runs, so an Approval wait is free.
 */
export class BudgetTracker {
  private steps = 0;
  private tokens = 0;
  private cost = 0;
  private pausedMs = 0;
  private readonly startedAt: number;

  constructor(
    private readonly budgets: Budgets,
    private readonly prices: PriceTable,
    private readonly clock: IClock,
  ) {
    this.startedAt = this.nowMs();
  }

  private nowMs(): number {
    return this.clock.now().getTime();
  }

  public get costUsd(): number {
    return this.cost;
  }

  public get elapsedMs(): number {
    return this.nowMs() - this.startedAt - this.pausedMs;
  }

  /** Wall-clock left before `budget_time`, never negative. */
  public remainingMs(): number {
    return Math.max(0, this.budgets.maxWallMs - this.elapsedMs);
  }

  public recordStep(): void {
    this.steps += 1;
  }

  /** Budgets for a child Loop: half of what is left here, never above the child's own `cap`. */
  public childBudgets(cap: Budgets): Budgets {
    const half = (left: number): number => Math.max(0, left) / 2;
    return {
      maxSteps: Math.min(cap.maxSteps, Math.floor(half(this.budgets.maxSteps - this.steps))),
      maxTokens: Math.min(cap.maxTokens, Math.floor(half(this.budgets.maxTokens - this.tokens))),
      maxCostUsd: Math.min(cap.maxCostUsd, half(this.budgets.maxCostUsd - this.cost)),
      maxWallMs: Math.min(cap.maxWallMs, Math.floor(half(this.remainingMs()))),
      approvalTimeoutMs: cap.approvalTimeoutMs,
    };
  }

  /** Charges a child Loop's spend to this Loop's totals. */
  public charge(spend: ChildSpend): void {
    this.tokens += spend.tokens;
    this.cost += spend.costUsd;
  }

  /** Adds one model call's usage and returns its cost in USD. */
  public recordUsage(model: string, usage: ModelUsage): number {
    const stepCost = this.prices.costUsd(model, usage);
    this.tokens += usage.inputTokens + usage.outputTokens;
    this.cost += stepCost;
    return stepCost;
  }

  /** Runs `wait` (an Approval wait) without its duration counting against the wall-clock budget. */
  public async pausedDuring<T>(wait: () => Promise<T>): Promise<T> {
    const pausedAt = this.nowMs();
    try {
      return await wait();
    } finally {
      this.pausedMs += this.nowMs() - pausedAt;
    }
  }

  /** The first budget that is used up, in the order tokens, cost, time, steps. */
  public exceeded(): BudgetStop | undefined {
    if (this.tokens >= this.budgets.maxTokens) return "budget_tokens";
    if (this.cost >= this.budgets.maxCostUsd) return "budget_cost";
    if (this.elapsedMs >= this.budgets.maxWallMs) return "budget_time";
    if (this.steps >= this.budgets.maxSteps) return "budget_steps";
    return undefined;
  }
}
