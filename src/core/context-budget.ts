import { estimateTokens } from "./estimate-tokens.ts";
import type { ToolSpec } from "./tool.ts";

/** What fills a Turn's context window, in the order it is reported. */
export const CONTEXT_COMPONENTS = [
  "soul",
  "tone",
  "session_summary",
  "history",
  "skill",
  "memories",
  "tools",
  "user_message",
] as const;

export type ContextComponent = (typeof CONTEXT_COMPONENTS)[number];
export type ContextTokens = Readonly<Record<ContextComponent, number>>;

/**
 * Estimated tokens (chars/4) per component of one Turn's context, and their total. An absent
 * component counts 0. The total equals the estimate of the messages and tool specs sent.
 */
export interface ContextBudget {
  readonly tokens: ContextTokens;
  readonly totalTokens: number;
}

const ATTRIBUTE_PREFIX = "context.tokens.";

/** A budget from the components given; every other component counts 0. */
export function contextBudget(parts: Partial<ContextTokens>): ContextBudget {
  const tokens = Object.fromEntries(CONTEXT_COMPONENTS.map((c) => [c, parts[c] ?? 0])) as Record<ContextComponent, number>;
  return { tokens, totalTokens: CONTEXT_COMPONENTS.reduce((sum, c) => sum + tokens[c], 0) };
}

/** The same budget with the offered tool definitions counted. */
export function withToolTokens(budget: ContextBudget, tools: number): ContextBudget {
  return contextBudget({ ...budget.tokens, tools });
}

/** Estimated tokens of the tool definitions offered to the model; none cost nothing. */
export function estimateToolSpecsTokens(specs: readonly ToolSpec[]): number {
  return specs.length === 0 ? 0 : estimateTokens(JSON.stringify(specs));
}

/** `context.tokens.<component>` for every component (zeros included) and `context.tokens.total`. */
export function contextBudgetAttributes(budget: ContextBudget): Readonly<Record<string, number>> {
  return {
    ...Object.fromEntries(CONTEXT_COMPONENTS.map((c) => [`${ATTRIBUTE_PREFIX}${c}`, budget.tokens[c]])),
    [`${ATTRIBUTE_PREFIX}total`]: budget.totalTokens,
  };
}

/**
 * The model window a Loop budgets against and the output reserve sent as `max_tokens`. The input
 * (messages and tool specs) must fit in `windowTokens − reserveTokens`.
 */
export interface ContextWindow {
  readonly windowTokens: number;
  readonly reserveTokens: number;
}

/** Tokens left for the input once the reply's reserve is set aside; never negative. */
export function inputBudgetTokens(window: ContextWindow): number {
  return Math.max(0, window.windowTokens - window.reserveTokens);
}
