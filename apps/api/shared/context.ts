import type { RecallConfig } from "@june/config";
import { ContextBuilder, type PersonaProvider } from "@june/context";
import type { IEmbedder, IMemoryRepository, IToneSource, ITracer } from "@june/core";
import { ActiveVersionCache, MemoryRecall } from "@june/memory";

export interface ContextDeps {
  readonly persona: PersonaProvider;
  readonly historyTokens: number;
  readonly recall: RecallConfig;
  readonly memories: IMemoryRepository;
  readonly embedder: IEmbedder;
  readonly tracer: ITracer;
  /** Source of the one tone hint after the Persona (Affect). Omit for no hint. */
  readonly tone?: IToneSource;
  /** Overrides the active-version cache TTL (tests). */
  readonly versionTtlMs?: number;
}

export interface MemoryContextParts {
  readonly context: ContextBuilder;
  readonly reader: MemoryRecall;
  /** The API's cache of the active Embedding version; `invalidate()` forces the next Turn to re-read `kv`. */
  readonly versions: ActiveVersionCache;
}

/** ContextBuilder v2 over `MemoryRecall`. Shared by `main.ts` and the evals so both use production wiring. */
export function createContext({
  persona,
  historyTokens,
  recall,
  memories,
  embedder,
  tracer,
  tone,
  versionTtlMs,
}: ContextDeps): MemoryContextParts {
  const versions = new ActiveVersionCache(memories, versionTtlMs === undefined ? {} : { ttlMs: versionTtlMs });
  const reader = new MemoryRecall({ repo: memories, embedder, versions, ranking: recall.ranking, tracer });
  const context = new ContextBuilder(persona, historyTokens, { reader, tokens: recall.memoryTokens }, tone);
  return { context, reader, versions };
}
