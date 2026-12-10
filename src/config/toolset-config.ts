import { z } from "zod";

import { invalidConfig } from "./config-error.ts";
import type { Env } from "./config.ts";

const DEFAULT_THRESHOLD = 0.17;
const DEFAULT_MAX_MATCHED = 3;
/** Share of the Tier window the offered tool specs may take when `JUNE_TOOL_TOKENS` is unset. */
const TOOL_WINDOW_SHARE = 0.15;

const blankAsUnset = (value: unknown): unknown => (value === "" ? undefined : value);

const toolsetEnvSchema = z.object({
  JUNE_TOOLSET_THRESHOLD: z.preprocess(
    blankAsUnset,
    z.coerce.number().min(0).max(1).default(DEFAULT_THRESHOLD),
  ),
  JUNE_TOOLSET_MAX: z.preprocess(
    blankAsUnset,
    z.coerce.number().int().min(0).default(DEFAULT_MAX_MATCHED),
  ),
  JUNE_TOOL_TOKENS: z.preprocess(blankAsUnset, z.coerce.number().int().positive().optional()),
});

/** How a Loop selects the toolsets it offers. */
export interface ToolsetConfig {
  /** Minimum cosine similarity between the query and a toolset's description. */
  readonly threshold: number;
  /** At most this many matched toolsets besides the pinned core. */
  readonly maxMatched: number;
  /** Tool budget in tokens; unset means 15 % of the Tier window. */
  readonly toolTokens?: number;
}

/** Validates `JUNE_TOOLSET_THRESHOLD`, `JUNE_TOOLSET_MAX` and `JUNE_TOOL_TOKENS`. Names every bad variable, never echoes values. */
export function loadToolsetConfig(env: Env = process.env): ToolsetConfig {
  const result = toolsetEnvSchema.safeParse(env);
  if (!result.success) throw invalidConfig(result.error.issues);
  const {
    JUNE_TOOLSET_THRESHOLD: threshold,
    JUNE_TOOLSET_MAX: maxMatched,
    JUNE_TOOL_TOKENS: toolTokens,
  } = result.data;
  return { threshold, maxMatched, ...(toolTokens === undefined ? {} : { toolTokens }) };
}

/** The tool budget for a Tier window: `JUNE_TOOL_TOKENS`, or 15 % of the window. */
export function toolBudgetTokens(config: ToolsetConfig, windowTokens: number): number {
  return config.toolTokens ?? Math.floor(windowTokens * TOOL_WINDOW_SHARE);
}
