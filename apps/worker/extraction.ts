import { createMemoryWrite } from "@app/api/shared/memory.ts";
import type { MemoryWriteConfig, RecallConfig } from "@june/config";
import type {
  EmbeddingVersion,
  IAuditLog,
  IEmbedder,
  IEventBus,
  IModelGateway,
  ITracer,
} from "@june/core";
import { ActiveVersionCache, MemoryExtractor, MemoryRecall } from "@june/memory";
import { SqliteMemoryRepository, SqliteMessageRepository, type JuneDb } from "@june/store";

/** What the worker needs to run Extraction. Optional: a worker without it leaves `memory.extract` jobs pending. */
export interface ExtractionDeps {
  /** Its `small` Tier reads the Turn. */
  readonly gateway: IModelGateway;
  readonly embedder: IEmbedder;
  /** `loadEmbedConfig().version`. */
  readonly wantedVersion: EmbeddingVersion;
  readonly writeConfig: MemoryWriteConfig;
  readonly recall: RecallConfig;
}

interface Collaborators {
  readonly db: JuneDb;
  readonly audit: IAuditLog;
  readonly events: IEventBus;
  readonly tracer: ITracer;
  readonly clock: () => number;
}

/** Builds the `MemoryExtractor` over the real store; the worker and the evals share it. */
export function createExtractor(deps: ExtractionDeps, { db, audit, events, tracer, clock }: Collaborators): MemoryExtractor {
  const repo = new SqliteMemoryRepository(db);
  const { writer } = createMemoryWrite({
    repo,
    embedder: deps.embedder,
    wantedVersion: deps.wantedVersion,
    audit,
    events,
    config: deps.writeConfig,
    clock,
  });
  const reader = new MemoryRecall({
    repo,
    embedder: deps.embedder,
    versions: new ActiveVersionCache(repo),
    ranking: deps.recall.ranking,
    tracer,
    now: () => new Date(clock()).toISOString(),
  });
  return new MemoryExtractor({
    gateway: deps.gateway,
    reader,
    writer,
    messages: new SqliteMessageRepository(db),
    ops: repo,
    tracer,
    clock,
  });
}
