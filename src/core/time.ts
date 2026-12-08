/** Milliseconds in one day. */
export const DAY_MS = 86_400_000;

/** Epoch ms as an ISO UTC string, the form every stored timestamp takes. */
export const isoAt = (epochMs: number): string => new Date(epochMs).toISOString();
