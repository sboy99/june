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
  /** Tool definition tokens the Grant allows but toolset selection did not send. Not part of the total. */
  readonly toolsSavedTokens: number;
}

const ATTRIBUTE_PREFIX = "context.tokens.";

/** A budget from the components given; every other component counts 0. */
export function contextBudget(parts: Partial<ContextTokens>, toolsSavedTokens = 0): ContextBudget {
  const tokens = Object.fromEntries(CONTEXT_COMPONENTS.map((c) => [c, parts[c] ?? 0])) as Record<
    ContextComponent,
    number
  >;
  return {
    tokens,
    totalTokens: CONTEXT_COMPONENTS.reduce((sum, c) => sum + tokens[c], 0),
    toolsSavedTokens,
  };
}

/** The same budget with the offered tool definitions counted, and those selection held back. */
export function withToolTokens(
  budget: ContextBudget,
  tools: number,
  savedTokens = 0,
): ContextBudget {
  return contextBudget({ ...budget.tokens, tools }, savedTokens);
}

/** Estimated tokens of the tool definitions offered to the model; none cost nothing. */
export function estimateToolSpecsTokens(specs: readonly ToolSpec[]): number {
  return specs.length === 0 ? 0 : estimateTokens(JSON.stringify(specs));
}

/** `context.tokens.<component>` for every component (zeros included), `context.tokens.total` and `context.tokens.tools_saved`. */
export function contextBudgetAttributes(budget: ContextBudget): Readonly<Record<string, number>> {
  return {
    ...Object.fromEntries(
      CONTEXT_COMPONENTS.map((c) => [`${ATTRIBUTE_PREFIX}${c}`, budget.tokens[c]]),
    ),
    [`${ATTRIBUTE_PREFIX}total`]: budget.totalTokens,
    [`${ATTRIBUTE_PREFIX}tools_saved`]: budget.toolsSavedTokens,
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
