import { z } from "zod";

import { invalidConfig } from "./config-error.ts";
import type { Env } from "./config.ts";

const DEFAULT_RATE_PER_MIN = 30;
const DEFAULT_RATE_BURST = 10;
const DEFAULT_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

const positive = (fallback: number) =>
  z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce.number().int().positive().default(fallback),
  );

const inboundEnvSchema = z.object({
  JUNE_RATE_LIMIT_PER_MIN: positive(DEFAULT_RATE_PER_MIN),
  JUNE_RATE_LIMIT_BURST: positive(DEFAULT_RATE_BURST),
  JUNE_IDEMPOTENCY_TTL_MS: positive(DEFAULT_IDEMPOTENCY_TTL_MS),
});

/** Inbound protection limits: the per-user token bucket and how long an Idempotency key is remembered. */
export interface InboundConfig {
  readonly rate: { readonly perMinute: number; readonly burst: number };
  readonly idempotencyTtlMs: number;
}

/** Validates the rate limit and Idempotency key variables. Names every bad one, never echoes values. */
export function loadInboundConfig(env: Env = process.env): InboundConfig {
  const result = inboundEnvSchema.safeParse(env);
  if (!result.success) throw invalidConfig(result.error.issues);
  const d = result.data;
  return {
    rate: { perMinute: d.JUNE_RATE_LIMIT_PER_MIN, burst: d.JUNE_RATE_LIMIT_BURST },
    idempotencyTtlMs: d.JUNE_IDEMPOTENCY_TTL_MS,
  };
}
