import { z } from "zod";
import type { EmbedType, EmbeddingVersion } from "@june/core";
import type { Env } from "./config.ts";
import { EMBED_SCOPE, type SecretStore } from "./secret-store.ts";

const DEFAULT_EMBED_TIMEOUT_MS = 15_000;

/** Blank values (an empty line in .env) count as unset. */
const blankAsUnset = (value: unknown): unknown => (value === "" ? undefined : value);

const embedEnvSchema = z.object({
  JUNE_EMBED_BASE_URL: z.preprocess(blankAsUnset, z.string().url()),
  JUNE_EMBED_MODEL: z.string().min(1),
  JUNE_EMBED_DIM: z.string().regex(/^[1-9]\d*$/).transform(Number),
  JUNE_EMBED_TYPE: z.preprocess(blankAsUnset, z.enum(["symmetric", "asymmetric"]).default("symmetric")),
  JUNE_EMBED_TIMEOUT_MS: z.coerce.number().int().positive().default(DEFAULT_EMBED_TIMEOUT_MS),
});

/** Embedding provider settings. The key is not here: read it with `readEmbedApiKey`. */
export interface EmbedConfig {
  readonly baseUrl: string;
  /** The wanted Embedding version: `JUNE_EMBED_MODEL` at `JUNE_EMBED_DIM`. */
  readonly version: EmbeddingVersion;
  readonly timeoutMs: number;
  /** `JUNE_EMBED_TYPE`: whether the model embeds queries and documents differently. Default `symmetric`. */
  readonly type: EmbedType;
}

/**
 * Validates the embed variables; `JUNE_EMBED_BASE_URL` defaults to `JUNE_LLM_BASE_URL`.
 * Names every bad variable, never echoes values.
 */
export function loadEmbedConfig(env: Env = process.env): EmbedConfig {
  const withDefaults = { ...env, JUNE_EMBED_BASE_URL: blankAsUnset(env.JUNE_EMBED_BASE_URL) ?? env.JUNE_LLM_BASE_URL };
  const result = embedEnvSchema.safeParse(withDefaults);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((i) => String(i.path[0])))];
    throw new Error(`Invalid configuration: ${names.join(", ")}`);
  }
  const d = result.data;
  return {
    baseUrl: d.JUNE_EMBED_BASE_URL,
    version: { model: d.JUNE_EMBED_MODEL, dim: d.JUNE_EMBED_DIM },
    timeoutMs: d.JUNE_EMBED_TIMEOUT_MS,
    type: d.JUNE_EMBED_TYPE,
  };
}

/** The embed key, read under scope `embed`: `JUNE_EMBED_API_KEY`, else `JUNE_LLM_API_KEY`. */
export function readEmbedApiKey(secrets: SecretStore, env: Env = process.env): string {
  const name = env.JUNE_EMBED_API_KEY ? "JUNE_EMBED_API_KEY" : "JUNE_LLM_API_KEY";
  return secrets.get(name, EMBED_SCOPE);
}
