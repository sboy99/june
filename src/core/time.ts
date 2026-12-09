/** Milliseconds in one day. */
export const DAY_MS = 86_400_000;

/** How long a tripped circuit breaker stays open before it lets a trial call through. */
export const DEFAULT_BREAKER_COOLDOWN_MS = 30_000;

/** Epoch ms as an ISO UTC string, the form every stored timestamp takes. */
export const isoAt = (epochMs: number): string => new Date(epochMs).toISOString();
