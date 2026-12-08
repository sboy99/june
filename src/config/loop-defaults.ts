import type { ModelPriceTable } from "@june/core";

/** Checked-in prices, USD per million tokens. A model that is not listed costs zero and is logged once. */
export const DEFAULT_MODEL_PRICES: ModelPriceTable = {
  "gpt-4o": { inputPerMillion: 2.5, outputPerMillion: 10 },
  "gpt-4o-mini": { inputPerMillion: 0.15, outputPerMillion: 0.6 },
};

/** Context window assumed for the main model, in tokens. */
export const CONTEXT_WINDOW_TOKENS = 32_000;

/** Fraction of the window at which old tool results are elided. */
export const COMPACTION_THRESHOLD = 0.75;
