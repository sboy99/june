import type { MemoryWriteConfig } from "@june/config";
import type {
  EmbeddingVersion,
  IAuditLog,
  IClock,
  IEmbedder,
  IEventBus,
  IIdGenerator,
  IMemoryRepository,
} from "@june/core";
import { MemoryAdmin, MemoryWriter, TtlPolicy } from "@june/memory";

import { createGate3 } from "./gates.ts";

export interface MemoryWriteDeps {
  readonly repo: IMemoryRepository;
  readonly embedder: IEmbedder;
  /** `loadEmbedConfig().version`; during a re-index writes embed with it and the active version. */
  readonly wantedVersion: EmbeddingVersion;
  readonly audit: IAuditLog;
  readonly events: IEventBus;
  readonly config: MemoryWriteConfig;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
}

export interface MemoryWrite {
  readonly writer: MemoryWriter;
  readonly admin: MemoryAdmin;
}

/**
 * Factory for the memory write path: Gate 3, the TTL policy, `MemoryWriter` and `MemoryAdmin`.
 * The API (viewer), the worker (Extraction) and the evals share it, so none runs a different Gate 3.
 */
export function createMemoryWrite(deps: MemoryWriteDeps): MemoryWrite {
  const { repo, embedder, wantedVersion, audit, events, config, clock, ids } = deps;
  const writer = new MemoryWriter({
    repo,
    gate3: createGate3({ audit, events, clock, maxChars: config.maxChars }),
    embedder,
    wantedVersion,
    ttl: new TtlPolicy(config.episodicTtlDays),
    audit,
    events,
    clock,
    ids,
  });
  return { writer, admin: new MemoryAdmin({ repo, writer, clock }) };
}
