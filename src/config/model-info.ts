import type { ModelInfoTable } from "@june/core";

/**
 * Checked-in model info: context window in tokens and prices in USD per million tokens. A model
 * that is not listed costs zero and budgets against `DEFAULT_WINDOW_TOKENS`, each logged once.
 */
export const DEFAULT_MODEL_INFO: ModelInfoTable = {
  "gpt-4o": { windowTokens: 128_000, inputPerMillion: 2.5, outputPerMillion: 10 },
  "gpt-4o-mini": { windowTokens: 128_000, inputPerMillion: 0.15, outputPerMillion: 0.6 },
};

/** Conservative window for a model the table does not list and no env override names. */
export const DEFAULT_WINDOW_TOKENS = 32_000;
