import { z } from "zod";
import type { Env } from "./config.ts";

const DEFAULT_MIN_TOOL_CALLS = 3;

const blankAsUnset = (value: unknown): unknown => (value === "" ? undefined : value);

const skillMinerEnvSchema = z.object({
  JUNE_SKILL_MIN_TOOL_CALLS: z.preprocess(
    blankAsUnset,
    z.string().regex(/^[1-9]\d*$/).transform(Number).default(DEFAULT_MIN_TOOL_CALLS),
  ),
});

/** What makes a Loop worth mining for a Skill. */
export interface SkillMinerConfig {
  /** The fewest Tool calls a Loop needs to count as multi-step. */
  readonly minToolCalls: number;
}

/** Validates `JUNE_SKILL_MIN_TOOL_CALLS`. Never echoes values. */
export function loadSkillMinerConfig(env: Env = process.env): SkillMinerConfig {
  const result = skillMinerEnvSchema.safeParse(env);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((i) => String(i.path[0])))];
    throw new Error(`Invalid configuration: ${names.join(", ")}`);
  }
  return { minToolCalls: result.data.JUNE_SKILL_MIN_TOOL_CALLS };
}
