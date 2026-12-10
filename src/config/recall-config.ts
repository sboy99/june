import { z } from "zod";

import { invalidConfig } from "./config-error.ts";
import type { Env } from "./config.ts";

const DEFAULT_MEMORY_TOKENS = 800;
const DEFAULT_RECALL_WEIGHTS = "0.6,0.2,0.2";
const DEFAULT_HALF_LIFE_DAYS = 30;
/**
 * Relevance floor for the `<memories>` block. Fused relevance is rank-based (RRF, k = 60): a Memory
 * both searches found in their top 20 scores at least 0.76; one found by a single search scores
 * 0.5 at rank 1 down to 0.38 at rank 20. Offline sweep (`evals/recall`, FakeEmbedder, 40 queries,
 * top 10 hits each): every floor up to 0.475 keeps all expected Memories the unfloored Recall
 * finds (0.546); 0.5 loses q37's only correct hit, a single-search match at vector rank 4 (0.477);
 * higher floors keep losing them. 0.45 keeps single-search hits ranked 1 to 7, the paraphrase
 * matches only the vector search finds, and drops the deeper single-search tail (ranks 8 to 20).
 * Re-run the sweep live (`JUNE_EVAL_LIVE=1`) before tuning.
 */
const DEFAULT_MIN_RELEVANCE = 0.45;
/** Weights are typed by hand, so allow float rounding in their sum. */
const WEIGHT_SUM_TOLERANCE = 1e-6;

/** Blank values (an empty line in .env) count as unset. */
const blankAsUnset = (value: unknown): unknown => (value === "" ? undefined : value);

const weightsSchema = z
  .string()
  .transform((text) => text.split(",").map((part) => part.trim()))
  .pipe(z.tuple([z.string(), z.string(), z.string()]))
  .transform((parts) => parts.map(Number))
  .pipe(z.array(z.number().finite().min(0).max(1)))
  .refine((weights) => Math.abs(weights.reduce((sum, w) => sum + w, 0) - 1) <= WEIGHT_SUM_TOLERANCE)
  .transform(([relevance = 0, recency = 0, importance = 0]) => ({
    relevance,
    recency,
    importance,
  }));

const recallEnvSchema = z.object({
  JUNE_MEMORY_TOKENS: z.preprocess(
    blankAsUnset,
    z.coerce.number().int().positive().default(DEFAULT_MEMORY_TOKENS),
  ),
  JUNE_MEMORY_MIN_RELEVANCE: z.preprocess(
    blankAsUnset,
    z.coerce.number().min(0).max(1).default(DEFAULT_MIN_RELEVANCE),
  ),
  JUNE_RECALL_WEIGHTS: z.preprocess(
    blankAsUnset,
    weightsSchema.default(weightsSchema.parse(DEFAULT_RECALL_WEIGHTS)),
  ),
  JUNE_RECALL_HALF_LIFE_DAYS: z.preprocess(
    blankAsUnset,
    z.coerce.number().positive().default(DEFAULT_HALF_LIFE_DAYS),
  ),
});

/** Recall and the `<memories>` block. Same shape as `RecallRanking` in `@june/memory`. */
export interface RecallConfig {
  /** Token budget for the `<memories>` block. */
  readonly memoryTokens: number;
  /** A recalled Memory whose fused relevance is below this is not sent (0 to 1). */
  readonly minRelevance: number;
  readonly ranking: {
    readonly weights: {
      readonly relevance: number;
      readonly recency: number;
      readonly importance: number;
    };
    readonly halfLifeDays: number;
  };
}

/**
 * Validates `JUNE_MEMORY_TOKENS`, `JUNE_MEMORY_MIN_RELEVANCE` (0 to 1), `JUNE_RECALL_WEIGHTS` (`relevance,recency,importance`, each 0 to 1,
 * summing to 1) and `JUNE_RECALL_HALF_LIFE_DAYS`. Names every bad variable, never echoes values.
 */
export function loadRecallConfig(env: Env = process.env): RecallConfig {
  const result = recallEnvSchema.safeParse(env);
  if (!result.success) {
    throw invalidConfig(result.error.issues);
  }
  const d = result.data;
  return {
    memoryTokens: d.JUNE_MEMORY_TOKENS,
    minRelevance: d.JUNE_MEMORY_MIN_RELEVANCE,
    ranking: { weights: d.JUNE_RECALL_WEIGHTS, halfLifeDays: d.JUNE_RECALL_HALF_LIFE_DAYS },
  };
}
