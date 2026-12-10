import { DEFAULT_BREAKER_COOLDOWN_MS } from "@june/core";
import { z } from "zod";

import { invalidConfig } from "./config-error.ts";
import type { Env } from "./config.ts";

const DEFAULT_DEADLINE_MS = 120_000;
const DEFAULT_BREAKER_FAILURES = 3;
const DEFAULT_RETRIES = 2;
const DEFAULT_RETRY_BASE_MS = 200;
const DEFAULT_RETRY_MAX_MS = 2_000;

const blankAsUnset = (value: unknown): unknown => (value === "" ? undefined : value);
const positive = (fallback: number) =>
  z.preprocess(blankAsUnset, z.coerce.number().int().positive().default(fallback));

const resilienceEnvSchema = z.object({
  JUNE_MODEL_DEADLINE_MS: positive(DEFAULT_DEADLINE_MS),
  JUNE_MODEL_BREAKER_FAILURES: positive(DEFAULT_BREAKER_FAILURES),
  JUNE_MODEL_BREAKER_COOLDOWN_MS: positive(DEFAULT_BREAKER_COOLDOWN_MS),
  JUNE_MODEL_RETRIES: z.preprocess(
    blankAsUnset,
    z.coerce.number().int().min(0).default(DEFAULT_RETRIES),
  ),
  JUNE_MODEL_RETRY_BASE_MS: positive(DEFAULT_RETRY_BASE_MS),
  JUNE_MODEL_RETRY_MAX_MS: positive(DEFAULT_RETRY_MAX_MS),
});

/** How the model gateway survives a failing provider. Shaped to be passed straight into `GatewayOptions`. */
export interface GatewayResilienceConfig {
  readonly deadlineMs: number;
  readonly breaker: { readonly failureThreshold: number; readonly cooldownMs: number };
  readonly retry: {
    readonly maxRetries: number;
    readonly baseDelayMs: number;
    readonly maxDelayMs: number;
  };
}

/** Validates the `JUNE_MODEL_*` resilience variables. Names every bad one, never echoes values. */
export function loadGatewayResilienceConfig(env: Env = process.env): GatewayResilienceConfig {
  const result = resilienceEnvSchema.safeParse(env);
  if (!result.success) {
    throw invalidConfig(result.error.issues);
  }
  const d = result.data;
  return {
    deadlineMs: d.JUNE_MODEL_DEADLINE_MS,
    breaker: {
      failureThreshold: d.JUNE_MODEL_BREAKER_FAILURES,
      cooldownMs: d.JUNE_MODEL_BREAKER_COOLDOWN_MS,
    },
    retry: {
      maxRetries: d.JUNE_MODEL_RETRIES,
      baseDelayMs: d.JUNE_MODEL_RETRY_BASE_MS,
      maxDelayMs: d.JUNE_MODEL_RETRY_MAX_MS,
    },
  };
}
