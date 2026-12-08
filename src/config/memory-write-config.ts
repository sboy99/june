import { z } from "zod";
import type { Env } from "./config.ts";

const DEFAULT_EPISODIC_TTL_DAYS = 180;
const DEFAULT_MEMORY_MAX_CHARS = 500;

/** Blank values (an empty line in .env) count as unset. */
const blankAsUnset = (value: unknown): unknown => (value === "" ? undefined : value);
const positiveInt = (fallback: number) =>
  z.preprocess(blankAsUnset, z.string().regex(/^[1-9]\d*$/).transform(Number).default(fallback));

const memoryWriteEnvSchema = z.object({
  JUNE_EPISODIC_TTL_DAYS: positiveInt(DEFAULT_EPISODIC_TTL_DAYS),
  JUNE_MEMORY_MAX_CHARS: positiveInt(DEFAULT_MEMORY_MAX_CHARS),
});

/** Settings of the Memory write path (Gate 3 and the TTL policy). */
export interface MemoryWriteConfig {
  readonly episodicTtlDays: number;
  /** Gate 3 size cap per Memory. */
  readonly maxChars: number;
}

/** Validates `JUNE_EPISODIC_TTL_DAYS` and `JUNE_MEMORY_MAX_CHARS`. Names every bad variable, never echoes values. */
export function loadMemoryWriteConfig(env: Env = process.env): MemoryWriteConfig {
  const result = memoryWriteEnvSchema.safeParse(env);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((i) => String(i.path[0])))];
    throw new Error(`Invalid configuration: ${names.join(", ")}`);
  }
  return { episodicTtlDays: result.data.JUNE_EPISODIC_TTL_DAYS, maxChars: result.data.JUNE_MEMORY_MAX_CHARS };
}
