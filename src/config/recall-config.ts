import { z } from "zod";
import type { Env } from "./config.ts";

const DEFAULT_MEMORY_TOKENS = 800;
const DEFAULT_RECALL_WEIGHTS = "0.6,0.2,0.2";
const DEFAULT_HALF_LIFE_DAYS = 30;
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
  .transform(([relevance = 0, recency = 0, importance = 0]) => ({ relevance, recency, importance }));

const recallEnvSchema = z.object({
  JUNE_MEMORY_TOKENS: z.preprocess(blankAsUnset, z.coerce.number().int().positive().default(DEFAULT_MEMORY_TOKENS)),
  JUNE_RECALL_WEIGHTS: z.preprocess(blankAsUnset, weightsSchema.default(weightsSchema.parse(DEFAULT_RECALL_WEIGHTS))),
  JUNE_RECALL_HALF_LIFE_DAYS: z.preprocess(blankAsUnset, z.coerce.number().positive().default(DEFAULT_HALF_LIFE_DAYS)),
});

/** Recall and the `<memories>` block. Same shape as `RecallRanking` in `@june/memory`. */
export interface RecallConfig {
  /** Token budget for the `<memories>` block. */
  readonly memoryTokens: number;
  readonly ranking: {
    readonly weights: { readonly relevance: number; readonly recency: number; readonly importance: number };
    readonly halfLifeDays: number;
  };
}

/**
 * Validates `JUNE_MEMORY_TOKENS`, `JUNE_RECALL_WEIGHTS` (`relevance,recency,importance`, each 0 to 1,
 * summing to 1) and `JUNE_RECALL_HALF_LIFE_DAYS`. Names every bad variable, never echoes values.
 */
export function loadRecallConfig(env: Env = process.env): RecallConfig {
  const result = recallEnvSchema.safeParse(env);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((i) => String(i.path[0])))];
    throw new Error(`Invalid configuration: ${names.join(", ")}`);
  }
  const d = result.data;
  return {
    memoryTokens: d.JUNE_MEMORY_TOKENS,
    ranking: { weights: d.JUNE_RECALL_WEIGHTS, halfLifeDays: d.JUNE_RECALL_HALF_LIFE_DAYS },
  };
}
