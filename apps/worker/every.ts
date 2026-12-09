import type { IClock } from "@june/core";

/**
 * Wraps `task` so a polling loop can call it on every pass and it runs at most once per `intervalMs`.
 * The first run is due `firstAfterMs` after creation (default: at once).
 */
export function every(
  intervalMs: number,
  task: () => Promise<void>,
  { clock, firstAfterMs = 0 }: { clock: IClock; firstAfterMs?: number },
): () => Promise<void> {
  const nowMs = (): number => clock.now().getTime();
  let nextAt = nowMs() + firstAfterMs;
  return async () => {
    if (nowMs() < nextAt) return;
    nextAt = nowMs() + intervalMs;
    await task();
  };
}
