import { embeddingVersionKey, withSpan } from "@june/core";
import type {
  Envelope,
  IClock,
  IMemoryReader,
  IMemoryRepository,
  ITracer,
  ITraceSpan,
  Memory,
  MemoryHit,
  MemoryQuery,
  RecallOptions,
} from "@june/core";

import type { MemoryIndex } from "./memory-index";
import { rankRecall, type RecallCandidate, type RecallRanking } from "./recall-ranker.ts";

/** Each search returns its top this many; the two lists are fused (D7). */
export const RECALL_SEARCH_K = 20;
const NO_VERSION = "none";
/** Orders by the fused search ranks alone (`RecallOptions.order: "relevance"`). */
const RELEVANCE_ONLY: RecallRanking = {
  weights: { relevance: 1, recency: 0, importance: 0 },
  halfLifeDays: 1,
};

export interface MemoryRecallDeps {
  readonly repo: Pick<IMemoryRepository, "keywordSearch" | "markRecalled">;
  readonly index: Pick<MemoryIndex, "search">;
  readonly ranking: RecallRanking;
  readonly tracer: ITracer;
  /** Live filters and recency are taken at the instant it reads. */
  readonly clock: IClock;
}

/** Second line of defence behind the repository's own filters: the Envelope's user, live rows only. */
const isRecallable = (m: Memory, userId: string, now: string): boolean =>
  m.userId === userId && m.supersededBy === null && (m.expiresAt === null || m.expiresAt > now);

/**
 * Ranked Recall: asks the memory index by meaning and the repository by keyword, fuses the two lists
 * by reciprocal rank and ranks with `rankRecall`. With no active version yet, it recalls by keyword
 * only. Stand-ins from the index during an embedder outage are ranked as vector results, marked on
 * their hits and on the span (`recall.degraded`). Store errors reject; the caller decides what a
 * failure means.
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
      const hits = await this.search(query, envelope.userId, options.order, span);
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
    order: RecallOptions["order"],
    span: ITraceSpan,
  ): Promise<readonly MemoryHit[]> {
    const now = this.now();
    const [{ version, memories: vector, standIn }, keyword] = await Promise.all([
      this.deps.index.search(userId, query.text, now, RECALL_SEARCH_K),
      this.deps.repo.keywordSearch(userId, query.text, RECALL_SEARCH_K, now),
    ]);
    span.setAttribute("recall.version", version ? embeddingVersionKey(version) : NO_VERSION);
    if (standIn) span.setAttribute("recall.degraded", true);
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
