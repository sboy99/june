import { embeddingVersionKey, REINDEX_JOB, reindexJobId } from "@june/core";
import type {
  EmbeddingVersion,
  Envelope,
  IClock,
  IMemoryRepository,
  JobRecord,
  ReindexPayload,
} from "@june/core";

import type { Reindexer } from "./reindexer.ts";

/** The part of `JobQueue` that scheduling needs (memory does not import `@june/jobs`). */
export interface ReindexQueue {
  get(id: string): Promise<JobRecord | null>;
  enqueue(
    kind: string,
    options: { readonly id: string; readonly payload: unknown },
  ): Promise<unknown>;
}

export interface ScheduleReindexDeps {
  readonly repo: IMemoryRepository;
  readonly queue: ReindexQueue;
  readonly reindexer: Reindexer;
  readonly clock: IClock;
}

export type ScheduleOutcome = "current" | "switched" | "enqueued";

/**
 * Worker start-up (D8). Same version: nothing. No active version and nothing to embed (a fresh
 * install): switch at once. Otherwise enqueue `memory.reindex:<version>` unless that job is still
 * pending or running. A finished job with the same id (switching back to an older model) gets a
 * time suffix. A duplicate is harmless anyway: the Reindexer holds a lock and finds nothing left.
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
  const key = embeddingVersionKey(wanted);
  const baseId = reindexJobId(key);
  const existing = await deps.queue.get(baseId);
  if (existing && (existing.status === "pending" || existing.status === "running"))
    return "enqueued";
  const payload: ReindexPayload = { version: key };
  await deps.queue.enqueue(REINDEX_JOB, {
    payload,
    id: existing ? `${baseId}:${deps.clock.now().getTime()}` : baseId,
  });
  return "enqueued";
}
