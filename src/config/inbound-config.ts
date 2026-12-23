import { z } from "zod";

import { invalidConfig } from "./config-error.ts";
import type { Env } from "./config.ts";

const DEFAULT_RATE_PER_MIN = 30;
const DEFAULT_RATE_BURST = 10;
const DEFAULT_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
/** Where Vite serves the web app in development. */
const DEFAULT_WEB_ORIGIN = "http://localhost:5173";

const positive = (fallback: number) =>
  z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce.number().int().positive().default(fallback),
  );

/** An origin exactly as a browser sends it: scheme, host and port, with nothing after. */
const origin = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z
    .string()
    .refine((value) => URL.canParse(value) && new URL(value).origin === value)
    .default(DEFAULT_WEB_ORIGIN),
);

const inboundEnvSchema = z.object({
  JUNE_RATE_LIMIT_PER_MIN: positive(DEFAULT_RATE_PER_MIN),
  JUNE_RATE_LIMIT_BURST: positive(DEFAULT_RATE_BURST),
  JUNE_IDEMPOTENCY_TTL_MS: positive(DEFAULT_IDEMPOTENCY_TTL_MS),
  JUNE_WEB_ORIGIN: origin,
});

/** Inbound settings: the per-user token bucket, how long an Idempotency key is remembered, and CORS. */
export interface InboundConfig {
  readonly rate: { readonly perMinute: number; readonly burst: number };
  readonly idempotencyTtlMs: number;
  /** The one origin whose pages a browser lets call the API. */
  readonly webOrigin: string;
}

/** Validates the rate limit, Idempotency key and web origin variables. Names every bad one, never echoes values. */
export function loadInboundConfig(env: Env = process.env): InboundConfig {
  const result = inboundEnvSchema.safeParse(env);
  if (!result.success) throw invalidConfig(result.error.issues);
  const d = result.data;
  return {
    rate: { perMinute: d.JUNE_RATE_LIMIT_PER_MIN, burst: d.JUNE_RATE_LIMIT_BURST },
    idempotencyTtlMs: d.JUNE_IDEMPOTENCY_TTL_MS,
    webOrigin: d.JUNE_WEB_ORIGIN,
  };
}
