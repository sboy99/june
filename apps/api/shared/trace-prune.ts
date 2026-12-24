import type { IClock } from "@june/core";
import { type SqliteTraceStore, TRACE_RETENTION_MS } from "@june/store";

const PRUNE_INTERVAL_MS = 24 * 60 * 60_000;

/**
 * Keeps the stored spans bounded in an API that runs with no worker: prunes now, then daily. The
 * worker prunes too, and a second delete of the same rows does nothing. Returns the stop.
 */
export function startTracePrune(
  traces: Pick<SqliteTraceStore, "prune">,
  clock: IClock,
  onError: (error: unknown) => void,
  intervalMs: number = PRUNE_INTERVAL_MS,
): () => void {
  const prune = () => void traces.prune(clock.now().getTime() - TRACE_RETENTION_MS).catch(onError);
  prune();
  const timer = setInterval(prune, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
