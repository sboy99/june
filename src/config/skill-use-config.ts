import { z } from "zod";
import type { Env } from "./config.ts";

const DEFAULT_SKILL_TOKENS = 400;
const DEFAULT_SKILL_THRESHOLD = 0.5;

const blankAsUnset = (value: unknown): unknown => (value === "" ? undefined : value);

const skillUseEnvSchema = z.object({
  JUNE_SKILL_TOKENS: z.preprocess(blankAsUnset, z.coerce.number().int().positive().default(DEFAULT_SKILL_TOKENS)),
  JUNE_SKILL_THRESHOLD: z.preprocess(blankAsUnset, z.coerce.number().min(0).max(1).default(DEFAULT_SKILL_THRESHOLD)),
});

/** How an active Skill is matched and injected. */
export interface SkillUseConfig {
  /** Token budget for the `<skill>` block. */
  readonly tokens: number;
  /** Minimum cosine similarity between the message and a Skill's description. */
  readonly threshold: number;
}

/** Validates `JUNE_SKILL_TOKENS` and `JUNE_SKILL_THRESHOLD`. Names every bad variable, never echoes values. */
export function loadSkillUseConfig(env: Env = process.env): SkillUseConfig {
  const result = skillUseEnvSchema.safeParse(env);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((i) => String(i.path[0])))];
    throw new Error(`Invalid configuration: ${names.join(", ")}`);
  }
  return { tokens: result.data.JUNE_SKILL_TOKENS, threshold: result.data.JUNE_SKILL_THRESHOLD };
}
