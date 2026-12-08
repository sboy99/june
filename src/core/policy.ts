import type { Principal } from "./envelope.ts";

export type ToolVerdict = "allow" | "ask" | "deny";

/** One Grant rule. Rules are ordered, first match wins, an unknown tool is deny. */
export interface ToolRule {
  readonly tool: string;
  /** Regular expression matched against the canonical JSON of the args. */
  readonly argsPattern?: string;
  readonly verdict: ToolVerdict;
}

export interface Budgets {
  readonly maxSteps: number;
  readonly maxTokens: number;
  readonly maxCostUsd: number;
  /** Wall-clock budget, excluding Approval waits. */
  readonly maxWallMs: number;
  readonly approvalTimeoutMs: number;
}

/** Typed object per Principal: which tools it may use and how much it may spend. */
export interface Policy {
  readonly principal: Principal;
  readonly grant: readonly ToolRule[];
  readonly budgets: Budgets;
}
