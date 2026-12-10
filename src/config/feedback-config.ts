import { z } from "zod";

import { invalidConfig } from "./config-error.ts";
import type { Env } from "./config.ts";

const DEFAULT_ABANDON_MINUTES = 30;
const DEFAULT_MIN_CONFIDENCE = 0.7;
const DEFAULT_LOOKBACK_HOURS = 24;
const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;

const blankAsUnset = (value: unknown): unknown => (value === "" ? undefined : value);
const positiveInt = (fallback: number) =>
  z.preprocess(
    blankAsUnset,
    z
      .string()
      .regex(/^[1-9]\d*$/)
      .transform(Number)
      .default(fallback),
  );

const feedbackEnvSchema = z.object({
  JUNE_FEEDBACK_ABANDON_MINUTES: positiveInt(DEFAULT_ABANDON_MINUTES),
  JUNE_FEEDBACK_ABANDON_LOOKBACK_HOURS: positiveInt(DEFAULT_LOOKBACK_HOURS),
  JUNE_FEEDBACK_MIN_CONFIDENCE: z.preprocess(
    blankAsUnset,
    z.coerce.number().min(0).max(1).default(DEFAULT_MIN_CONFIDENCE),
  ),
});

/** Thresholds for inferred Feedback (Correction, Re-ask, Abandon). */
export interface FeedbackConfig {
  /** Idle time after an assistant reply, with no follow-up, before the Turn counts as an Abandon. */
  readonly abandonMs: number;
  /** The least classifier confidence (0 to 1) at which a Correction or Re-ask is recorded. */
  readonly minConfidence: number;
  /** How far back the Abandon sweep looks for replies it has not recorded yet. */
  readonly abandonLookbackMs: number;
}

/** Validates the `JUNE_FEEDBACK_*` variables. Never echoes values. */
export function loadFeedbackConfig(env: Env = process.env): FeedbackConfig {
  const result = feedbackEnvSchema.safeParse(env);
  if (!result.success) {
    throw invalidConfig(result.error.issues);
  }
  const d = result.data;
  return {
    abandonMs: d.JUNE_FEEDBACK_ABANDON_MINUTES * MS_PER_MINUTE,
    minConfidence: d.JUNE_FEEDBACK_MIN_CONFIDENCE,
    abandonLookbackMs: d.JUNE_FEEDBACK_ABANDON_LOOKBACK_HOURS * MS_PER_HOUR,
  };
}
