import { z } from "zod";

import { invalidConfig } from "./config-error.ts";
import type { Env } from "./config.ts";

const DEFAULT_MIN_INJECTIONS = 10;
const DEFAULT_MAX_BAD_RATE = 0.3;

const blankAsUnset = (value: unknown): unknown => (value === "" ? undefined : value);

const skillLifecycleEnvSchema = z.object({
  JUNE_SKILL_DEPRECATE_MIN_INJECTIONS: z.preprocess(
    blankAsUnset,
    z
      .string()
      .regex(/^[1-9]\d*$/)
      .transform(Number)
      .default(DEFAULT_MIN_INJECTIONS),
  ),
  JUNE_SKILL_DEPRECATE_BAD_RATE: z.preprocess(
    blankAsUnset,
    z.coerce.number().min(0).max(1).default(DEFAULT_MAX_BAD_RATE),
  ),
});

/** When the Lifecycle sweep deprecates a weak Skill (spec decision 10). */
export interface SkillLifecycleConfig {
  /** A Skill injected fewer times than this is never deprecated. */
  readonly minInjections: number;
  /** A Skill whose Correction or thumbs-down rate is above this is deprecated. */
  readonly maxBadRate: number;
}

/** Validates `JUNE_SKILL_DEPRECATE_MIN_INJECTIONS` and `JUNE_SKILL_DEPRECATE_BAD_RATE`. Never echoes values. */
export function loadSkillLifecycleConfig(env: Env = process.env): SkillLifecycleConfig {
  const result = skillLifecycleEnvSchema.safeParse(env);
  if (!result.success) {
    throw invalidConfig(result.error.issues);
  }
  return {
    minInjections: result.data.JUNE_SKILL_DEPRECATE_MIN_INJECTIONS,
    maxBadRate: result.data.JUNE_SKILL_DEPRECATE_BAD_RATE,
  };
}
