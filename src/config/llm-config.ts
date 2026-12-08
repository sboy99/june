import { z } from "zod";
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
});

/** Model provider settings. The API key is not here: read it from SecretStore under `model`. */
export interface LlmConfig {
  readonly baseUrl: string;
  readonly mainModel: string;
  readonly smallModel: string;
  readonly fallbackModel: string | undefined;
  readonly timeoutMs: number;
}

/** Validates the required model variables; names every bad one, never echoes values. */
export function loadLlmConfig(env: Env = process.env): LlmConfig {
  const result = llmEnvSchema.safeParse(env);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((i) => String(i.path[0])))];
    throw new Error(`Invalid configuration: ${names.join(", ")}`);
  }
  const d = result.data;
  return {
    baseUrl: d.JUNE_LLM_BASE_URL,
    mainModel: d.JUNE_LLM_MODEL_MAIN,
    smallModel: d.JUNE_LLM_MODEL_SMALL ?? d.JUNE_LLM_MODEL_MAIN,
    fallbackModel: d.JUNE_LLM_MODEL_FALLBACK,
    timeoutMs: d.JUNE_LLM_TIMEOUT_MS,
  };
}
