import { z } from "zod";

import { invalidConfig } from "./config-error.ts";
import type { Env } from "./config.ts";

const DEFAULT_LLM_TIMEOUT_MS = 15_000;

/** Optional variables are treated as unset when empty (a blank line in .env). */
const optionalName = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.string().min(1).optional(),
);

const llmEnvSchema = z.object({
  JUNE_LLM_BASE_URL: z.string().url(),
  JUNE_LLM_API_KEY: z.string().min(1),
  JUNE_LLM_MODEL_MAIN: z.string().min(1),
  JUNE_LLM_MODEL_SMALL: optionalName,
  JUNE_LLM_MODEL_FALLBACK: optionalName,
  JUNE_LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(DEFAULT_LLM_TIMEOUT_MS),
  JUNE_LLM_RATE_LIMIT_PER_MIN: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce.number().int().positive().optional(),
  ),
});

/** Model provider settings. The API key is not here: read it from SecretStore under `model`. */
export interface LlmConfig {
  readonly baseUrl: string;
  readonly mainModel: string;
  readonly smallModel: string;
  readonly fallbackModel: string | undefined;
  readonly timeoutMs: number;
  /** `JUNE_LLM_RATE_LIMIT_PER_MIN`: most provider requests per minute, chat and embeddings together. Unset: no limit. */
  readonly rateLimitPerMin: number | undefined;
}

/** Validates the required model variables; names every bad one, never echoes values. */
export function loadLlmConfig(env: Env = process.env): LlmConfig {
  const result = llmEnvSchema.safeParse(env);
  if (!result.success) {
    throw invalidConfig(result.error.issues);
  }
  const d = result.data;
  return {
    baseUrl: d.JUNE_LLM_BASE_URL,
    mainModel: d.JUNE_LLM_MODEL_MAIN,
    smallModel: d.JUNE_LLM_MODEL_SMALL ?? d.JUNE_LLM_MODEL_MAIN,
    fallbackModel: d.JUNE_LLM_MODEL_FALLBACK,
    timeoutMs: d.JUNE_LLM_TIMEOUT_MS,
    rateLimitPerMin: d.JUNE_LLM_RATE_LIMIT_PER_MIN,
  };
}
