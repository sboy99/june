import type { InboundDeduper, TokenAuth, TokenBucketLimiter } from "@june/inbound";
import type { MiddlewareHandler } from "hono";

/** Inbound protection collaborators. Each is optional: omit one and its protection is off. */
export interface InboundDeps {
  /** Bearer tokens. With none created the API stays open; once one exists every route but health needs one. */
  readonly auth?: TokenAuth;
  /** Per-user rate limit on message-creating routes. */
  readonly limiter?: TokenBucketLimiter;
  /** Makes a retried message request run its Turn once. */
  readonly deduper?: InboundDeduper;
  /** The web app's origin, which CORS lets call the API. Omit and no other origin may. */
  readonly webOrigin?: string;
}

/** Liveness and readiness probes are never behind a token or a rate limit. */
const EXEMPT_PATHS: ReadonlySet<string> = new Set(["/healthz", "/readyz"]);

/** Rejects requests without a valid bearer token once any token exists. */
export function requireToken(auth: TokenAuth): MiddlewareHandler {
  return async (c, next) => {
    if (EXEMPT_PATHS.has(c.req.path) || (await auth.mode()) === "open") return next();
    const result = await auth.authenticate(c.req.header("authorization"));
    if (result.ok) return next();
    return c.json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
  };
}

const MAX_IDEMPOTENCY_KEY_LENGTH = 255;
const PRINTABLE_ASCII_NO_SPACE = /^[\x21-\x7e]+$/;

export type ParsedIdempotencyKey =
  | { readonly ok: true; readonly key: string | undefined }
  | { readonly ok: false; readonly error: string };

/** Validates the optional `Idempotency-Key` header: 1 to 255 printable ASCII characters, no spaces. */
export function parseIdempotencyKey(header: string | undefined): ParsedIdempotencyKey {
  if (header === undefined) return { ok: true, key: undefined };
  if (header.length > MAX_IDEMPOTENCY_KEY_LENGTH || !PRINTABLE_ASCII_NO_SPACE.test(header)) {
    return {
      ok: false,
      error: `Idempotency-Key must be 1 to ${MAX_IDEMPOTENCY_KEY_LENGTH} printable characters without spaces`,
    };
  }
  return { ok: true, key: header };
}
