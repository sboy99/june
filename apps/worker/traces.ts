import type { IClock } from "@june/core";
import { type JuneDb, SqliteTraceStore } from "@june/store";

import { every } from "./every.ts";
import { logCount } from "./worker-log.ts";

const PRUNE_INTERVAL_MS = 24 * 60 * 60_000;
/** How long a Turn can be opened in the trace view. Spans no user owns go the same way. */
export const TRACE_RETENTION_MS = 30 * 24 * 60 * 60_000;

/** Keeps the stored spans bounded. The JSON Lines trace files are not touched. */
export function createTraceSweep(db: JuneDb, clock: IClock): () => Promise<void> {
  const traces = new SqliteTraceStore(db);
  return every(
    PRUNE_INTERVAL_MS,
    async () =>
      logCount(
        "trace spans pruned:",
        await traces.prune(clock.now().getTime() - TRACE_RETENTION_MS),
      ),
    { clock },
  );
}
