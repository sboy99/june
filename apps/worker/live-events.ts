import type { IClock } from "@june/core";
import { type JuneDb, SqliteLiveEventLog } from "@june/store";

import { every } from "./every.ts";
import { logCount } from "./worker-log.ts";

const PRUNE_INTERVAL_MS = 10 * 60_000;
/** An open stream reads a row within a second; the rest of the hour is slack. */
const RETENTION_MS = 60 * 60_000;

/** Keeps the `/events` change log small. The API never deletes from it. */
export function createLiveEventSweep(db: JuneDb, clock: IClock): () => Promise<void> {
  const log = new SqliteLiveEventLog(db);
  return every(
    PRUNE_INTERVAL_MS,
    async () =>
      logCount("live events pruned:", await log.prune(clock.now().getTime() - RETENTION_MS)),
    { clock },
  );
}
