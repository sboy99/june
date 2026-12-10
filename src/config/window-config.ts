import type { ContextWindow, ModelInfoTable, Tier } from "@june/core";
import { ConfigError } from "@june/errors";
import { z } from "zod";

import { invalidConfig } from "./config-error.ts";
import type { Env } from "./config.ts";
import { DEFAULT_WINDOW_TOKENS } from "./model-info.ts";

const DEFAULT_OUTPUT_RESERVE_TOKENS = 4000;
/** History a resolved window must still hold after the reserve, the Soul and the pinned toolset. */
export const MIN_HISTORY_TOKENS = 2000;

const RESERVE_VARIABLE = "JUNE_LLM_OUTPUT_RESERVE_TOKENS";
const WINDOW_VARIABLE = {
  main: "JUNE_LLM_WINDOW_TOKENS_MAIN",
  small: "JUNE_LLM_WINDOW_TOKENS_SMALL",
  fallback: "JUNE_LLM_WINDOW_TOKENS_FALLBACK",
} as const;

/** A Tier, or the Fallback model the breaker may switch either Tier to. */
type WindowSlot = keyof typeof WINDOW_VARIABLE;
const WINDOW_SLOTS = Object.keys(WINDOW_VARIABLE) as WindowSlot[];

/** Blank values (an empty line in .env) count as unset. */
const blankAsUnset = (value: unknown): unknown => (value === "" ? undefined : value);
const optionalTokens = z.preprocess(blankAsUnset, z.coerce.number().int().positive().optional());

const windowEnvSchema = z.object({
  [RESERVE_VARIABLE]: z.preprocess(
    blankAsUnset,
    z.coerce.number().int().positive().default(DEFAULT_OUTPUT_RESERVE_TOKENS),
  ),
  [WINDOW_VARIABLE.main]: optionalTokens,
  [WINDOW_VARIABLE.small]: optionalTokens,
  [WINDOW_VARIABLE.fallback]: optionalTokens,
});

/** The output reserve and any per-Tier window override. */
export interface WindowConfig {
  readonly reserveTokens: number;
  readonly overrides: Readonly<Partial<Record<WindowSlot, number>>>;
}

/** Validates the window variables; names every bad one, never echoes values. */
export function loadWindowConfig(env: Env = process.env): WindowConfig {
  const result = windowEnvSchema.safeParse(env);
  if (!result.success) throw invalidConfig(result.error.issues);
  const d = result.data;
  const overrides = Object.fromEntries(
    WINDOW_SLOTS.flatMap((slot) => {
      const value = d[WINDOW_VARIABLE[slot]];
      return value === undefined ? [] : [[slot, value]];
    }),
  );
  return { reserveTokens: d[RESERVE_VARIABLE], overrides };
}

/** The model behind each Tier and the optional Fallback model. */
export interface TierModels {
  readonly main: string;
  readonly small: string;
  readonly fallback?: string | undefined;
}

/** A Tier's window and reserve, and the variable that sets the window it budgets against. */
export interface TierWindow extends ContextWindow {
  readonly variable: string;
}

export type TierWindows = Readonly<Record<Tier, TierWindow>>;

/**
 * Each Tier's window: the `JUNE_LLM_WINDOW_TOKENS_<TIER>` override, else the table, else
 * `DEFAULT_WINDOW_TOKENS` with one `warn` per unknown model. With a Fallback model each Tier takes
 * the smaller of its own and the Fallback's window, because the breaker can switch a request after
 * its context is built.
 */
export function resolveTierWindows(
  models: TierModels,
  config: WindowConfig,
  table: ModelInfoTable,
  warn: (message: string) => void,
): TierWindows {
  const warned = new Set<string>();
  const windowOf = (slot: WindowSlot, model: string): number => {
    const override = config.overrides[slot];
    if (override !== undefined) return override;
    const listed = Object.hasOwn(table, model) ? table[model] : undefined;
    if (listed) return listed.windowTokens;
    if (!warned.has(model)) {
      warned.add(model);
      warn(
        `model ${model} has no listed context window; budgeting against ${DEFAULT_WINDOW_TOKENS} tokens (set ${WINDOW_VARIABLE[slot]})`,
      );
    }
    return DEFAULT_WINDOW_TOKENS;
  };
  const fallback =
    models.fallback === undefined ? undefined : windowOf("fallback", models.fallback);
  const tierWindow = (tier: Tier): TierWindow => {
    const own = windowOf(tier, models[tier]);
    const fallbackSmaller = fallback !== undefined && fallback < own;
    return {
      windowTokens: fallbackSmaller ? fallback : own,
      reserveTokens: config.reserveTokens,
      variable: WINDOW_VARIABLE[fallbackSmaller ? "fallback" : tier],
    };
  };
  return { main: tierWindow("main"), small: tierWindow("small") };
}

/** What every Loop request holds before any history: the Soul and the toolset always offered. */
export interface WindowNeeds {
  readonly soulTokens: number;
  readonly pinnedToolTokens: number;
}

/**
 * Throws one `ConfigError` when a resolved window cannot hold the reserve, the Soul, the pinned
 * toolset and `MIN_HISTORY_TOKENS`. It names the window variable and the reserve variable.
 */
export function assertWindowsFit(
  windows: Readonly<Record<string, TierWindow>>,
  needs: WindowNeeds,
): void {
  const needed = (w: TierWindow): number =>
    w.reserveTokens + needs.soulTokens + needs.pinnedToolTokens + MIN_HISTORY_TOKENS;
  const tooSmall = Object.values(windows).filter((w) => w.windowTokens < needed(w));
  if (tooSmall.length === 0) return;
  const variables = [...new Set([...tooSmall.map((w) => w.variable), RESERVE_VARIABLE])];
  throw new ConfigError(`Invalid configuration: ${variables.join(", ")}`, { variables });
}
