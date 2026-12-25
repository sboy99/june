import { embeddingVersionKey, withSpan } from "@june/core";
import type {
  EmbeddingVersion,
  Envelope,
  IClock,
  IEmbedder,
  IMemoryReader,
  IMemoryRepository,
  ITracer,
  ITraceSpan,
  Memory,
  MemoryHit,
  MemoryQuery,
  RecallOptions,
} from "@june/core";

import { rankRecall, type RecallCandidate, type RecallRanking } from "./recall-ranker.ts";

/** Each search returns its top this many; the two lists are fused (D7). */
export const RECALL_SEARCH_K = 20;
const NO_VERSION = "none";
/** Orders by the fused search ranks alone (`RecallOptions.order: "relevance"`). */
const RELEVANCE_ONLY: RecallRanking = {
  weights: { relevance: 1, recency: 0, importance: 0 },
  halfLifeDays: 1,
};

/** The list ranked as vector results; `standIn` when it is recent memories instead. */
interface VectorList {
  readonly memories: readonly Memory[];
  readonly standIn: boolean;
}
const NO_VECTOR_HITS: VectorList = { memories: [], standIn: false };

/** Where the active Embedding version comes from; `ActiveVersionCache` in production. */
export interface ActiveVersionSource {
  get(): Promise<EmbeddingVersion | null>;
  /**
   * Re-reads the version, bypassing any cache. Recall calls it when the cached version finds no
   * vectors: a re-index may have switched and deleted that version's vectors since the last read.
   */
  refresh?(): Promise<EmbeddingVersion | null>;
}

export interface MemoryRecallDeps {
  readonly repo: Pick<
    IMemoryRepository,
    "vectorSearch" | "keywordSearch" | "listLive" | "markRecalled"
  >;
  readonly embedder: IEmbedder;
  readonly versions: ActiveVersionSource;
  readonly ranking: RecallRanking;
  readonly tracer: ITracer;
  /** Live filters and recency are taken at the instant it reads. */
  readonly clock: IClock;
}

/** Second line of defence behind the repository's own filters: the Envelope's user, live rows only. */
const isRecallable = (m: Memory, userId: string, now: string): boolean =>
  m.userId === userId && m.supersededBy === null && (m.expiresAt === null || m.expiresAt > now);

/**
 * Ranked Recall: embeds the query with the active Embedding version, runs the vector and keyword
 * searches, fuses them by reciprocal rank and ranks with `rankRecall`. With no active version yet,
 * it recalls by keyword only. When the query cannot be embedded, the newest live Semantic memories
 * stand in for the vector results (marked `recall.degraded`), so an outage does not make june forget
 * the user. Store errors reject; the caller decides what a failure means.
 */
export class MemoryRecall implements IMemoryReader {
  constructor(private readonly deps: MemoryRecallDeps) {}

  private now(): string {
    return this.deps.clock.now().toISOString();
  }

  public recall(
    query: MemoryQuery,
    envelope: Envelope,
    options: RecallOptions = {},
  ): Promise<readonly MemoryHit[]> {
    const spanOptions = {
      traceId: envelope.traceId,
      ...(options.parent ? { parent: options.parent } : {}),
    };
    return withSpan(this.deps.tracer, "recall", spanOptions, async (span) => {
      const version = await this.deps.versions.get();
      span.setAttribute("recall.version", version ? embeddingVersionKey(version) : NO_VERSION);
      const hits = await this.search(query, envelope.userId, version, options.order, span);
      span.setAttribute("recall.hits", hits.length);
      if (options.order !== "relevance") this.stampRecalled(envelope.userId, hits, span);
      return hits;
    });
  }

  /** Fire and forget: the reply never waits on `last_recalled_at`, and a failed write only marks the span. */
  private stampRecalled(userId: string, hits: readonly MemoryHit[], span: ITraceSpan): void {
    if (hits.length === 0) return;
    const ids = hits.map((h) => h.memory.id);
    this.deps.repo
      .markRecalled(userId, ids, this.now())
      .catch(() => span.setAttribute("recall.mark_failed", true));
  }

  private async search(
    query: MemoryQuery,
    userId: string,
    version: EmbeddingVersion | null,
    order: RecallOptions["order"],
    span: ITraceSpan,
  ): Promise<readonly MemoryHit[]> {
    const now = this.now();
    const [{ memories: vector, standIn }, keyword] = await Promise.all([
      version ? this.vectorOrRecentHits(query.text, userId, version, now, span) : NO_VECTOR_HITS,
      this.deps.repo.keywordSearch(userId, query.text, RECALL_SEARCH_K, now),
    ]);
    const byId = new Map<string, Memory>();
    for (const m of [...vector, ...keyword]) {
      const wanted = !query.kinds || query.kinds.includes(m.kind);
      if (wanted && isRecallable(m, userId, now)) byId.set(m.id, m);
    }
    const candidates = [...byId.values()].map((m) => toCandidate(m, vector, keyword));
    return rankRecall(candidates, now, order === "relevance" ? RELEVANCE_ONLY : this.deps.ranking)
      .slice(0, query.limit)
      .map(({ id, score, relevance }) => ({
        memory: byId.get(id)!,
        score,
        relevance,
        standIn: standIn && vector.some((m) => m.id === id),
      }));
  }

  private async vectorOrRecentHits(
    text: string,
    userId: string,
    version: EmbeddingVersion,
    now: string,
    span: ITraceSpan,
  ): Promise<VectorList> {
    const hits = await this.vectorHits(text, userId, version, now);
    if (hits !== null) return { memories: hits, standIn: false };
    span.setAttribute("recall.degraded", true);
    const recent = await this.deps.repo.listLive(userId, now, "semantic");
    return { memories: recent.slice(0, RECALL_SEARCH_K), standIn: true };
  }

  /**
   * Vector search under the cached version. Empty means the cache may be stale (a re-index switched
   * and deleted that version's vectors), so it re-reads the version and retries if it changed.
   */
  private async vectorHits(
    text: string,
    userId: string,
    version: EmbeddingVersion,
    now: string,
  ): Promise<readonly Memory[] | null> {
    const hits = await this.vectorSearch(text, userId, version, now);
    if (hits === null || hits.length > 0 || !this.deps.versions.refresh) return hits;
    const fresh = await this.deps.versions.refresh();
    if (!fresh || embeddingVersionKey(fresh) === embeddingVersionKey(version)) return hits;
    return this.vectorSearch(text, userId, fresh, now);
  }

  /** Null when the embedder fails; its `embed` span records why. */
  private async vectorSearch(
    text: string,
    userId: string,
    version: EmbeddingVersion,
    now: string,
  ): Promise<readonly Memory[] | null> {
    let embedding: Float32Array | undefined;
    try {
      [embedding] = await this.deps.embedder.embed([text], version, "query");
    } catch {
      return null;
    }
    if (!embedding) return [];
    return this.deps.repo.vectorSearch(userId, embedding, version, RECALL_SEARCH_K, now);
  }
}

const rankIn = (list: readonly Memory[], id: string): number | null => {
  const index = list.findIndex((m) => m.id === id);
  return index === -1 ? null : index + 1;
};

const toCandidate = (
  m: Memory,
  vector: readonly Memory[],
  keyword: readonly Memory[],
): RecallCandidate => ({
  id: m.id,
  kind: m.kind,
  createdAt: m.createdAt,
  importance: m.importance,
  lastRecalledAt: m.lastRecalledAt,
  vectorRank: rankIn(vector, m.id),
  keywordRank: rankIn(keyword, m.id),
});
