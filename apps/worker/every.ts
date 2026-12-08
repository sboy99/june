/**
 * Wraps `task` so a polling loop can call it on every pass and it runs at most once per `intervalMs`.
 * The first run is due `firstAfterMs` after creation (default: at once).
 */
export function every(
  intervalMs: number,
  task: () => Promise<void>,
  { firstAfterMs = 0, clock = Date.now }: { firstAfterMs?: number; clock?: () => number } = {},
): () => Promise<void> {
  let nextAt = clock() + firstAfterMs;
  return async () => {
    if (clock() < nextAt) return;
    nextAt = clock() + intervalMs;
    await task();
  };
}
