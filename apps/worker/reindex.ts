import type { EmbeddingVersion, Envelope, IAuditLog, IClock, IEmbedder } from "@june/core";
import type { JobQueue, LeaseLock } from "@june/jobs";
import {
  MemoryIndex,
  Reindexer,
  type ScheduleOutcome,
  scheduleReindex,
  uncachedVersions,
} from "@june/memory";
import { type JuneDb, SqliteMemoryRepository } from "@june/store";

export interface ReindexDeps {
  readonly embedder: IEmbedder;
  /** `loadEmbedConfig().version`. */
  readonly wantedVersion: EmbeddingVersion;
}

interface Collaborators {
  readonly db: JuneDb;
  readonly audit: IAuditLog;
  readonly queue: JobQueue;
  readonly lock: LeaseLock;
  readonly clock: IClock;
}

export interface Reindex {
  /** The `memory.reindex` job handler body. */
  readonly reindexer: Reindexer;
  /** Worker start-up: switch at once on a fresh install, or enqueue the re-index. */
  readonly schedule: (envelope: Envelope) => Promise<ScheduleOutcome>;
  /** Embeds one batch of Memories written while the embedder was down. Returns how many. */
  readonly backfill: () => Promise<number>;
}

/** Builds the `Reindexer` over the real store; the worker and the evals share it. */
export function createReindex(
  deps: ReindexDeps,
  { db, audit, queue, lock, clock }: Collaborators,
): Reindex {
  const repo = new SqliteMemoryRepository(db);
  const { embedder, wantedVersion } = deps;
  const versions = uncachedVersions(repo);
  const index = new MemoryIndex({ repo, embedder, versions, wantedVersion });
  const reindexer = new Reindexer({ repo, index, lock, audit, clock });
  return {
    reindexer,
    schedule: (envelope) =>
      scheduleReindex({ repo, queue, reindexer, clock }, deps.wantedVersion, envelope),
    backfill: () => index.backfill(),
  };
}
