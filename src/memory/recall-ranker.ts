import { DAY_MS, HALF_LIFE_BASE, type MemoryKind } from "@june/core";

/** Reciprocal rank fusion constant. */
export const RRF_K = 60;
const SEARCH_LISTS = 2;
const MAX_RRF = SEARCH_LISTS / (RRF_K + 1);

export interface RecallWeights {
  readonly relevance: number;
  readonly recency: number;
  readonly importance: number;
}

export interface RecallRanking {
  readonly weights: RecallWeights;
  /** Episodic recency halves every this many days. */
  readonly halfLifeDays: number;
}

/** One Memory found by either search. A rank is 1-based; null when that search did not find it. */
export interface RecallCandidate {
  readonly id: string;
  readonly kind: MemoryKind;
  readonly createdAt: string;
  readonly importance: number;
  /** When Recall last returned it; a recent recall keeps its Importance from decaying. */
  readonly lastRecalledAt?: string | null;
  readonly vectorRank: number | null;
  readonly keywordRank: number | null;
}

export interface RankedCandidate {
  readonly id: string;
  readonly score: number;
  /** Fused search relevance alone, 0 to 1 (1 = first in both searches). */
  readonly relevance: number;
}

const rrfTerm = (rank: number | null): number => (rank === null ? 0 : 1 / (RRF_K + rank));
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** RRF of both ranks, normalised so the top hit of both searches is 1. */
function relevance(c: RecallCandidate): number {
  return (rrfTerm(c.vectorRank) + rrfTerm(c.keywordRank)) / MAX_RRF;
}

/** Exponential decay for Episodic memories; Semantic memories always score 1 (decision 14). */
function recency(c: RecallCandidate, nowMs: number, halfLifeDays: number): number {
  if (c.kind === "semantic") return 1;
  const ageDays = Math.max(0, nowMs - Date.parse(c.createdAt)) / DAY_MS;
  return Math.pow(HALF_LIFE_BASE, ageDays / halfLifeDays);
}

/**
 * Importance discounted by staleness: it halves every half-life since the Memory was last recalled
 * (or created, if never). Only the score changes; the stored Importance is never written.
 */
function decayedImportance(c: RecallCandidate, nowMs: number, halfLifeDays: number): number {
  const lastTouchedMs = Math.max(
    Date.parse(c.createdAt),
    c.lastRecalledAt ? Date.parse(c.lastRecalledAt) : -Infinity,
  );
  const staleDays = Math.max(0, nowMs - lastTouchedMs) / DAY_MS;
  return clamp01(c.importance) * Math.pow(HALF_LIFE_BASE, staleDays / halfLifeDays);
}

/**
 * Pure: scores candidates as `w.relevance·relevance + w.recency·recency + w.importance·importance`
 * and returns them best first.
 */
export function rankRecall(
  candidates: readonly RecallCandidate[],
  now: string,
  { weights, halfLifeDays }: RecallRanking,
): readonly RankedCandidate[] {
  const nowMs = Date.parse(now);
  return candidates
    .map((c) => ({ c, fused: relevance(c) }))
    .map(({ c, fused }) => ({
      id: c.id,
      relevance: fused,
      score:
        weights.relevance * fused +
        weights.recency * recency(c, nowMs, halfLifeDays) +
        weights.importance * decayedImportance(c, nowMs, halfLifeDays),
    }))
    .sort((a, b) => b.score - a.score);
}
