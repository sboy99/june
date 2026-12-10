import { expect, test } from "bun:test";

import { DAY_MS } from "@june/core";

import { rankRecall, type RecallCandidate, type RecallRanking } from "./recall-ranker.ts";

const NOW = "2026-06-01T00:00:00.000Z";

const daysAgo = (days: number): string => new Date(Date.parse(NOW) - days * DAY_MS).toISOString();

const candidate = (overrides: Partial<RecallCandidate> = {}): RecallCandidate => ({
  id: "m1",
  kind: "semantic",
  createdAt: NOW,
  importance: 0,
  vectorRank: null,
  keywordRank: null,
  ...overrides,
});

const only = (weights: RecallRanking["weights"]): RecallRanking => ({ weights, halfLifeDays: 30 });
const scoreOf = (c: RecallCandidate, ranking: RecallRanking): number =>
  rankRecall([c], NOW, ranking)[0]!.score;

test("relevance is 1 for the top hit of both searches and falls with rank (RRF, k = 60)", () => {
  const ranking = only({ relevance: 1, recency: 0, importance: 0 });

  expect(scoreOf(candidate({ vectorRank: 1, keywordRank: 1 }), ranking)).toBeCloseTo(1, 6);
  // One list only, rank 1: (1/61) / (2/61) = 0.5.
  expect(scoreOf(candidate({ vectorRank: 1 }), ranking)).toBeCloseTo(0.5, 6);
  // Rank 1 and rank 4: (1/61 + 1/64) / (2/61).
  expect(scoreOf(candidate({ vectorRank: 1, keywordRank: 4 }), ranking)).toBeCloseTo(0.9765625, 6);
  expect(scoreOf(candidate(), ranking)).toBe(0);
});

test("an Episodic memory's recency halves every half-life", () => {
  const ranking = only({ relevance: 0, recency: 1, importance: 0 });

  expect(scoreOf(candidate({ kind: "episodic", createdAt: NOW }), ranking)).toBeCloseTo(1, 6);
  expect(scoreOf(candidate({ kind: "episodic", createdAt: daysAgo(30) }), ranking)).toBeCloseTo(
    0.5,
    6,
  );
  expect(scoreOf(candidate({ kind: "episodic", createdAt: daysAgo(60) }), ranking)).toBeCloseTo(
    0.25,
    6,
  );
});

test("the half-life comes from the ranking settings", () => {
  const ranking: RecallRanking = {
    weights: { relevance: 0, recency: 1, importance: 0 },
    halfLifeDays: 10,
  };

  expect(scoreOf(candidate({ kind: "episodic", createdAt: daysAgo(10) }), ranking)).toBeCloseTo(
    0.5,
    6,
  );
});

test("a Semantic memory always scores full recency, however old", () => {
  const ranking = only({ relevance: 0, recency: 1, importance: 0 });

  expect(scoreOf(candidate({ kind: "semantic", createdAt: daysAgo(3650) }), ranking)).toBe(1);
});

test("a memory dated in the future scores no more than full recency", () => {
  const ranking = only({ relevance: 0, recency: 1, importance: 0 });

  expect(scoreOf(candidate({ kind: "episodic", createdAt: daysAgo(-5) }), ranking)).toBe(1);
});

test("importance is used as given, clamped to 0..1", () => {
  const ranking = only({ relevance: 0, recency: 0, importance: 1 });

  expect(scoreOf(candidate({ importance: 0.7 }), ranking)).toBeCloseTo(0.7, 6);
  expect(scoreOf(candidate({ importance: 3 }), ranking)).toBe(1);
  expect(scoreOf(candidate({ importance: -1 }), ranking)).toBe(0);
});

test("the score is 0.6 relevance + 0.2 recency + 0.2 importance with the default weights", () => {
  const ranking: RecallRanking = {
    weights: { relevance: 0.6, recency: 0.2, importance: 0.2 },
    halfLifeDays: 30,
  };
  const c = candidate({ kind: "episodic", createdAt: daysAgo(30), importance: 0.5, vectorRank: 1 });

  // 0.6 * 0.5 + 0.2 * 0.5 + 0.2 * 0.25 (importance halved by 30 days of age)
  expect(scoreOf(c, ranking)).toBeCloseTo(0.45, 6);
});

test("returns candidates best first, keeping their ids", () => {
  const ranking = only({ relevance: 1, recency: 0, importance: 0 });
  const ranked = rankRecall(
    [
      candidate({ id: "low", keywordRank: 5 }),
      candidate({ id: "top", vectorRank: 1, keywordRank: 1 }),
      candidate({ id: "mid", vectorRank: 2 }),
    ],
    NOW,
    ranking,
  );

  expect(ranked.map((r) => r.id)).toEqual(["top", "mid", "low"]);
});

test("importance is discounted by age: it halves every half-life since the Memory was created", () => {
  const ranking = only({ relevance: 0, recency: 0, importance: 1 });

  expect(scoreOf(candidate({ importance: 0.8, createdAt: daysAgo(30) }), ranking)).toBeCloseTo(
    0.4,
    6,
  );
  expect(
    scoreOf(candidate({ kind: "episodic", importance: 0.8, createdAt: daysAgo(60) }), ranking),
  ).toBeCloseTo(0.2, 6);
});

test("a recent last_recalled_at keeps importance fresh, however old the Memory", () => {
  const ranking = only({ relevance: 0, recency: 0, importance: 1 });
  const old = candidate({ importance: 0.8, createdAt: daysAgo(300) });

  expect(scoreOf({ ...old, lastRecalledAt: daysAgo(30) }, ranking)).toBeCloseTo(0.4, 6);
  expect(scoreOf({ ...old, lastRecalledAt: NOW }, ranking)).toBeCloseTo(0.8, 6);
  expect(scoreOf({ ...old, lastRecalledAt: null }, ranking)).toBeLessThan(0.01);
});
