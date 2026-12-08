import { z } from "zod";
import type { Env } from "./config.ts";

/** A Feedback kind's fixed change to trust and mood. Rapport moves only in Reflection, by `rapportDelta`. */
export interface AffectDelta {
  readonly trust: number;
  readonly mood: number;
}

export interface AffectConfig {
  /** Hours for the mood to fall halfway to neutral. */
  readonly moodHalfLifeHours: number;
  /** How far one Reflection cycle moves rapport (0..1). */
  readonly rapportDelta: number;
  readonly deltas: {
    readonly thumbs_up: AffectDelta;
    readonly thumbs_down: AffectDelta;
    readonly correction: AffectDelta;
    readonly re_ask: AffectDelta;
    readonly abandon: AffectDelta;
  };
}

const DEFAULT_HALF_LIFE_HOURS = 6;
const DEFAULT_THUMBS_TRUST = 0.02;
const DEFAULT_THUMBS_MOOD = 0.2;
const DEFAULT_CORRECTION_TRUST = 0.05;
const DEFAULT_RE_ASK_MOOD = 0.1;
const DEFAULT_ABANDON_MOOD = 0.1;
const DEFAULT_RAPPORT_DELTA = 0.02;

const build = (
  moodHalfLifeHours: number,
  thumbsTrust: number,
  thumbsMood: number,
  correctionTrust: number,
  reAskMood: number,
  abandonMood: number,
  rapportDelta: number,
): AffectConfig => ({
  moodHalfLifeHours,
  rapportDelta,
  deltas: {
    thumbs_up: { trust: thumbsTrust, mood: thumbsMood },
    thumbs_down: { trust: -thumbsTrust, mood: -thumbsMood },
    correction: { trust: -correctionTrust, mood: 0 },
    re_ask: { trust: 0, mood: -reAskMood },
    abandon: { trust: 0, mood: -abandonMood },
  },
});

export const DEFAULT_AFFECT_CONFIG: AffectConfig = build(
  DEFAULT_HALF_LIFE_HOURS,
  DEFAULT_THUMBS_TRUST,
  DEFAULT_THUMBS_MOOD,
  DEFAULT_CORRECTION_TRUST,
  DEFAULT_RE_ASK_MOOD,
  DEFAULT_ABANDON_MOOD,
  DEFAULT_RAPPORT_DELTA,
);

/** Blank values (an empty line in .env) count as unset. */
const blankAsUnset = (value: unknown): unknown => (value === "" ? undefined : value);
const size = (fallback: number) => z.preprocess(blankAsUnset, z.coerce.number().min(0).max(1).default(fallback));

const affectEnvSchema = z.object({
  JUNE_AFFECT_MOOD_HALF_LIFE_HOURS: z.preprocess(blankAsUnset, z.coerce.number().positive().default(DEFAULT_HALF_LIFE_HOURS)),
  JUNE_AFFECT_THUMBS_TRUST_DELTA: size(DEFAULT_THUMBS_TRUST),
  JUNE_AFFECT_THUMBS_MOOD_DELTA: size(DEFAULT_THUMBS_MOOD),
  JUNE_AFFECT_CORRECTION_TRUST_DELTA: size(DEFAULT_CORRECTION_TRUST),
  JUNE_AFFECT_RE_ASK_MOOD_DELTA: size(DEFAULT_RE_ASK_MOOD),
  JUNE_AFFECT_ABANDON_MOOD_DELTA: size(DEFAULT_ABANDON_MOOD),
  JUNE_AFFECT_RAPPORT_DELTA: size(DEFAULT_RAPPORT_DELTA),
});

/**
 * Validates the Affect half-life and the Feedback deltas (sizes, 0 to 1; the sign comes from the kind).
 * Names every bad variable, never echoes values.
 */
export function loadAffectConfig(env: Env = process.env): AffectConfig {
  const result = affectEnvSchema.safeParse(env);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((i) => String(i.path[0])))];
    throw new Error(`Invalid configuration: ${names.join(", ")}`);
  }
  const d = result.data;
  return build(
    d.JUNE_AFFECT_MOOD_HALF_LIFE_HOURS,
    d.JUNE_AFFECT_THUMBS_TRUST_DELTA,
    d.JUNE_AFFECT_THUMBS_MOOD_DELTA,
    d.JUNE_AFFECT_CORRECTION_TRUST_DELTA,
    d.JUNE_AFFECT_RE_ASK_MOOD_DELTA,
    d.JUNE_AFFECT_ABANDON_MOOD_DELTA,
    d.JUNE_AFFECT_RAPPORT_DELTA,
  );
}
