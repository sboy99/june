import { createMemoryWrite } from "@app/api/shared/memory.ts";
import type { MemoryWriteConfig, ReflectionConfig } from "@june/config";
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
import type { JobQueue, LeaseLock } from "@june/jobs";
import { ReflectionAgent, ReflectionTrigger, Reflector } from "@june/reflection";
import {
  JuneDb,
  SqliteAffectRepository,
  SqliteFeedbackRepository,
  SqliteMemoryRepository,
  SqliteMessageRepository,
  SqliteReflectionRunRepository,
} from "@june/store";

/** What the worker needs to run Reflection. Optional: a worker without it never enqueues or runs one. */
export interface ReflectionDeps {
  /** Its `small` Tier reads the Window. */
  readonly gateway: IModelGateway;
  readonly prompts: IPromptRegistry;
  readonly embedder: IEmbedder;
  /** `loadEmbedConfig().version`. */
  readonly wantedVersion: EmbeddingVersion;
  readonly writeConfig: MemoryWriteConfig;
  readonly config: ReflectionConfig;
  /** How far one cycle moves rapport (`loadAffectConfig().rapportDelta`). */
  readonly rapportDelta: number;
}

interface Collaborators {
  readonly db: JuneDb;
  readonly audit: IAuditLog;
  readonly events: IEventBus;
  readonly tracer: ITracer;
  readonly queue: JobQueue;
  readonly lock: LeaseLock;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
}

export interface Reflection {
  /** The `reflection.run` job handler body. */
  readonly reflector: Reflector;
  /** Call on a timer: enqueues a Reflection for each user who is due one. */
  readonly trigger: ReflectionTrigger;
}

/** Builds the `Reflector` and its trigger over the real store; the worker and the evals share it. */
export function createReflection(
  deps: ReflectionDeps,
  { db, audit, events, tracer, queue, lock, clock, ids }: Collaborators,
): Reflection {
  const repo = new SqliteMemoryRepository(db);
  const messages = new SqliteMessageRepository(db);
  const runs = new SqliteReflectionRunRepository(db);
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
  const reflector = new Reflector({
    agent: new ReflectionAgent(deps.gateway, deps.prompts),
    messages,
    feedback: new SqliteFeedbackRepository(db),
    memory: repo,
    writer,
    runs,
    lock,
    tracer,
    rapport: { affect: new SqliteAffectRepository(db), delta: deps.rapportDelta },
    clock,
    ids,
  });
  const trigger = new ReflectionTrigger({
    messages,
    memory: repo,
    runs,
    jobs: queue,
    config: deps.config,
    clock,
  });
  return { reflector, trigger };
}
