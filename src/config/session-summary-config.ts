import { z } from "zod";

import { invalidConfig } from "./config-error.ts";
import type { Env } from "./config.ts";

const DEFAULT_SUMMARY_TOKENS = 500;

const blankAsUnset = (value: unknown): unknown => (value === "" ? undefined : value);

const sessionSummaryEnvSchema = z.object({
  JUNE_SUMMARY_TOKENS: z.preprocess(
    blankAsUnset,
    z.coerce.number().int().positive().default(DEFAULT_SUMMARY_TOKENS),
  ),
});

/** The Session summary of the Turns that fell out of the history window. */
export interface SessionSummaryConfig {
  /** Cap on the summary; it also comes out of the history budget. */
  readonly tokens: number;
}

/** Validates `JUNE_SUMMARY_TOKENS`. Names the bad variable, never echoes the value. */
export function loadSessionSummaryConfig(env: Env = process.env): SessionSummaryConfig {
  const result = sessionSummaryEnvSchema.safeParse(env);
  if (!result.success) {
    throw invalidConfig(result.error.issues);
  }
  return { tokens: result.data.JUNE_SUMMARY_TOKENS };
}
