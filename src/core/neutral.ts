import type { Affect } from "./learning.ts";

/** The level Affect starts at and rapport and trust drift around (both run 0 to 1). */
export const NEUTRAL_LEVEL = 0.5;
export const NEUTRAL_RAPPORT = NEUTRAL_LEVEL;
export const NEUTRAL_TRUST = NEUTRAL_LEVEL;
/** Mood is -1 to 1 and neutral at 0. */
export const NEUTRAL_MOOD = 0;
/** A half-life decay is `HALF_LIFE_BASE ^ (elapsed / half-life)`. */
export const HALF_LIFE_BASE = 0.5;

/** The Affect a user starts from: neutral rapport, trust and mood, no cause Turns. */
export const neutralAffect = (userId: string, at: string): Affect => ({
  userId,
  rapport: NEUTRAL_RAPPORT,
  trust: NEUTRAL_TRUST,
  mood: NEUTRAL_MOOD,
  moodAt: at,
  causeTurnIds: [],
  updatedAt: at,
});
