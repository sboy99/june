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

/** Price of one model, in USD per million tokens. */
export interface ModelPrice {
  readonly inputPerMillion: number;
  readonly outputPerMillion: number;
}

/** Model name to price. A model missing from the table costs zero. */
export type ModelPriceTable = Readonly<Record<string, ModelPrice>>;

/** What june knows about one model: its context window, in tokens, and its price. */
export interface ModelInfo extends ModelPrice {
  readonly windowTokens: number;
}

/** Model name to window and price; also a `ModelPriceTable`, so costs are priced from it. */
export type ModelInfoTable = Readonly<Record<string, ModelInfo>>;
