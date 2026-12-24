import { createVersionCache } from "@app/api/shared/context.ts";
import { createMemoryWrite } from "@app/api/shared/memory.ts";
import { loadMemoryWriteConfig } from "@june/config";
import type { IAuditLog, IClock, IEmbedder, IIdGenerator } from "@june/core";
import { InProcessEventBus } from "@june/events";
import { FakeEmbedder, QueryEmbeddingCache } from "@june/gateway";
import { type JuneDb, SqliteMemoryRepository } from "@june/store";

import { EVAL_EMBEDDING_VERSION, type EvalMemoryOptions } from "./eval-app-types.ts";

export interface EvalMemoryDeps {
  readonly db: JuneDb;
  readonly memory: EvalMemoryOptions;
  readonly audit: IAuditLog;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
}

/** The Memory side of an eval app: repository, embedder, write path, version cache. */
export function buildEvalMemory({ db, memory, audit, clock, ids }: EvalMemoryDeps) {
  const memories = new SqliteMemoryRepository(db);
  const embedder: IEmbedder = memory.embedder ?? new FakeEmbedder();
  const { admin, writer, gate3 } = createMemoryWrite({
    repo: memories,
    embedder,
    wantedVersion: EVAL_EMBEDDING_VERSION,
    audit,
    events: new InProcessEventBus(),
    config: loadMemoryWriteConfig({}),
    clock,
    ids,
  });
  // As in main.ts: Recall, Skill matching and toolset selection embed the query once and share it.
  const queryEmbedder = new QueryEmbeddingCache(embedder);
  const versions = createVersionCache(memories, clock, memory.versionTtlMs ?? 0);
  return { memories, embedder, admin, writer, gate3, queryEmbedder, versions };
}
