import { z } from "zod";
import type { Env } from "./config.ts";

const DEFAULT_WINDOW_TURNS = 10;
const DEFAULT_IDLE_MINUTES = 10;
const MS_PER_MINUTE = 60_000;

const blankAsUnset = (value: unknown): unknown => (value === "" ? undefined : value);
const positiveInt = (fallback: number) =>
  z.preprocess(blankAsUnset, z.string().regex(/^[1-9]\d*$/).transform(Number).default(fallback));

const reflectionEnvSchema = z.object({
  JUNE_REFLECTION_TURNS: positiveInt(DEFAULT_WINDOW_TURNS),
  JUNE_REFLECTION_IDLE_MINUTES: positiveInt(DEFAULT_IDLE_MINUTES),
});

/** When a Reflection is enqueued and how big its Window is. */
export interface ReflectionConfig {
  /** Finished Turns that trigger a Reflection, and the most a Window holds. */
  readonly windowTurns: number;
  /** Idle time after the last Turn that triggers a Reflection when at least one Turn is new. */
  readonly idleMs: number;
}

/** Validates `JUNE_REFLECTION_TURNS` and `JUNE_REFLECTION_IDLE_MINUTES`. Never echoes values. */
export function loadReflectionConfig(env: Env = process.env): ReflectionConfig {
  const result = reflectionEnvSchema.safeParse(env);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((i) => String(i.path[0])))];
    throw new Error(`Invalid configuration: ${names.join(", ")}`);
  }
  return {
    windowTurns: result.data.JUNE_REFLECTION_TURNS,
    idleMs: result.data.JUNE_REFLECTION_IDLE_MINUTES * MS_PER_MINUTE,
  };
}
