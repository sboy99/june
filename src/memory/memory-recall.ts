import { embeddingVersionKey, withSpan } from "@june/core";
import type {
  EmbeddingVersion,
  Envelope,
  IEmbedder,
  IMemoryReader,
  IMemoryRepository,
  ITracer,
  Memory,
  MemoryHit,
  MemoryQuery,
  RecallOptions,
} from "@june/core";
import { rankRecall, type RecallCandidate, type RecallRanking } from "./recall-ranker.ts";

/** Each search returns its top this many; the two lists are fused (D7). */
export const RECALL_SEARCH_K = 20;
const NO_VERSION = "none";

/** Where the active Embedding version comes from; `ActiveVersionCache` in production. */
export interface ActiveVersionSource {
  get(): Promise<EmbeddingVersion | null>;
}

export interface MemoryRecallDeps {
  readonly repo: Pick<IMemoryRepository, "vectorSearch" | "keywordSearch">;
  readonly embedder: IEmbedder;
  readonly versions: ActiveVersionSource;
  readonly ranking: RecallRanking;
  readonly tracer: ITracer;
  /** ISO time; live filters and recency are taken at this instant. */
  readonly now?: () => string;
}

/** Second line of defence behind the repository's own filters: the Envelope's user, live rows only. */
const isRecallable = (m: Memory, userId: string, now: string): boolean =>
  m.userId === userId && m.supersededBy === null && (m.expiresAt === null || m.expiresAt > now);

/**
 * Ranked Recall: embeds the query with the active Embedding version, runs the vector and keyword
 * searches, fuses them by reciprocal rank and ranks with `rankRecall`. With no active version yet,
 * it recalls by keyword only. Errors (embedder, store) reject; the caller decides what a failure means.
 */
export class MemoryRecall implements IMemoryReader {
  private readonly now: () => string;

  constructor(private readonly deps: MemoryRecallDeps) {
    this.now = deps.now ?? (() => new Date().toISOString());
  }

  recall(query: MemoryQuery, envelope: Envelope, options: RecallOptions = {}): Promise<readonly MemoryHit[]> {
    const spanOptions = { traceId: envelope.traceId, ...(options.parent ? { parent: options.parent } : {}) };
    return withSpan(this.deps.tracer, "recall", spanOptions, async (span) => {
      const version = await this.deps.versions.get();
      span.setAttribute("recall.version", version ? embeddingVersionKey(version) : NO_VERSION);
      const hits = await this.search(query, envelope.userId, version);
      span.setAttribute("recall.hits", hits.length);
      return hits;
    });
  }

  private async search(query: MemoryQuery, userId: string, version: EmbeddingVersion | null): Promise<readonly MemoryHit[]> {
    const now = this.now();
    const [vector, keyword] = await Promise.all([
      version ? this.vectorSearch(query.text, userId, version, now) : [],
      this.deps.repo.keywordSearch(userId, query.text, RECALL_SEARCH_K, now),
    ]);
    const byId = new Map<string, Memory>();
    for (const m of [...vector, ...keyword]) {
      const wanted = !query.kinds || query.kinds.includes(m.kind);
      if (wanted && isRecallable(m, userId, now)) byId.set(m.id, m);
    }
    const candidates = [...byId.values()].map((m) => toCandidate(m, vector, keyword));
    return rankRecall(candidates, now, this.deps.ranking)
      .slice(0, query.limit)
      .map(({ id, score }) => ({ memory: byId.get(id)!, score }));
  }

  private async vectorSearch(text: string, userId: string, version: EmbeddingVersion, now: string): Promise<readonly Memory[]> {
    const [embedding] = await this.deps.embedder.embed([text], version);
    if (!embedding) return [];
    return this.deps.repo.vectorSearch(userId, embedding, version, RECALL_SEARCH_K, now);
  }
}

const rankIn = (list: readonly Memory[], id: string): number | null => {
  const index = list.findIndex((m) => m.id === id);
  return index === -1 ? null : index + 1;
};

const toCandidate = (m: Memory, vector: readonly Memory[], keyword: readonly Memory[]): RecallCandidate => ({
  id: m.id,
  kind: m.kind,
  createdAt: m.createdAt,
  importance: m.importance,
  vectorRank: rankIn(vector, m.id),
  keywordRank: rankIn(keyword, m.id),
});
