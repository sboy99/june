import { embeddingVersionKey, REINDEX_JOB } from "@june/core";
import type { EmbeddingVersion, Envelope, IMemoryRepository, ReindexPayload } from "@june/core";
import type { JobQueue } from "@june/jobs";
import type { Reindexer } from "./reindexer.ts";

export interface ScheduleReindexDeps {
  readonly repo: IMemoryRepository;
  readonly queue: JobQueue;
  readonly reindexer: Reindexer;
}

export type ScheduleOutcome = "current" | "switched" | "enqueued";

/**
 * Worker start-up (D8). Same version: nothing. No active version and nothing to embed (a fresh
 * install): switch at once. Otherwise enqueue `memory.reindex`; a duplicate job is harmless
 * because the Reindexer holds a lock and finds nothing left to do.
 */
export async function scheduleReindex(
  deps: ScheduleReindexDeps,
  wanted: EmbeddingVersion,
  envelope: Envelope,
): Promise<ScheduleOutcome> {
  const active = await deps.repo.getActiveVersion();
  if (active && embeddingVersionKey(active) === embeddingVersionKey(wanted)) return "current";
  if (!active && (await deps.repo.listMissingVectors(wanted, 1)).length === 0) {
    await deps.reindexer.switchTo(wanted, envelope);
    return "switched";
  }
  const payload: ReindexPayload = { version: embeddingVersionKey(wanted) };
  await deps.queue.enqueue(REINDEX_JOB, { payload });
  return "enqueued";
}
