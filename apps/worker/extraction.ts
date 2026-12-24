import { createMemoryWrite } from "@app/api/shared/memory.ts";
import type { MemoryWriteConfig, RecallConfig } from "@june/config";
import type {
  EmbeddingVersion,
  IAuditLog,
  IClock,
  IEmbedder,
  IEventBus,
  IIdGenerator,
  IModelGateway,
  IPromptRegistry,
  ITracer,
} from "@june/core";
import { ActiveVersionCache, MemoryExtractor, MemoryIndex, MemoryRecall } from "@june/memory";
import { type JuneDb, SqliteMemoryRepository, SqliteMessageRepository } from "@june/store";

/** What the worker needs to run Extraction. Optional: a worker without it leaves `memory.extract` jobs pending. */
export interface ExtractionDeps {
  /** Its `small` Tier reads the Turn. */
  readonly gateway: IModelGateway;
  readonly prompts: IPromptRegistry;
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
  readonly clock: IClock;
  readonly ids: IIdGenerator;
}

/** Builds the `MemoryExtractor` over the real store; the worker and the evals share it. */
export function createExtractor(
  deps: ExtractionDeps,
  { db, audit, events, tracer, clock, ids }: Collaborators,
): MemoryExtractor {
  const repo = new SqliteMemoryRepository(db);
  const { writer } = createMemoryWrite({
    repo,
    embedder: deps.embedder,
    wantedVersion: deps.wantedVersion,
    audit,
    events,
    config: deps.writeConfig,
    clock,
    ids,
  });
  const index = new MemoryIndex({
    repo,
    embedder: deps.embedder,
    versions: new ActiveVersionCache(repo, { clock }),
    wantedVersion: null,
  });
  const reader = new MemoryRecall({
    repo,
    index,
    ranking: deps.recall.ranking,
    tracer,
    clock,
  });
  return new MemoryExtractor({
    gateway: deps.gateway,
    prompts: deps.prompts,
    reader,
    writer,
    messages: new SqliteMessageRepository(db),
    ops: repo,
    tracer,
    clock,
  });
}
