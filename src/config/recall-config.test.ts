import { expect, test } from "bun:test";

import { loadRecallConfig } from "./recall-config.ts";

test("defaults to an 800-token memory block, a 0.45 relevance floor, weights 0.6,0.2,0.2 and a 30-day half-life", () => {
  expect(loadRecallConfig({})).toEqual({
    memoryTokens: 800,
    minRelevance: 0.45,
    ranking: { weights: { relevance: 0.6, recency: 0.2, importance: 0.2 }, halfLifeDays: 30 },
  });
});

test("reads the budget, weights and half-life from env", () => {
  const recall = loadRecallConfig({
    JUNE_MEMORY_TOKENS: "300",
    JUNE_MEMORY_MIN_RELEVANCE: "0.3",
    JUNE_RECALL_WEIGHTS: " 0.5, 0.25 ,0.25 ",
    JUNE_RECALL_HALF_LIFE_DAYS: "7.5",
  });

  expect(recall).toEqual({
    memoryTokens: 300,
    minRelevance: 0.3,
    ranking: { weights: { relevance: 0.5, recency: 0.25, importance: 0.25 }, halfLifeDays: 7.5 },
  });
});

test("accepts weights whose sum is 1 up to float rounding", () => {
  expect(loadRecallConfig({ JUNE_RECALL_WEIGHTS: "0.7,0.1,0.2" }).ranking.weights.relevance).toBe(
    0.7,
  );
});

test.each(["0.6,0.3,0.2", "1,1,1"])("weights %s that do not sum to 1 fail startup", (weights) => {
  expect(() => loadRecallConfig({ JUNE_RECALL_WEIGHTS: weights })).toThrow(/JUNE_RECALL_WEIGHTS/);
});

test.each(["0.5,0.5", "a,b,c", "1.2,-0.1,-0.1"])(
  "malformed weights %p fail naming the variable",
  (weights) => {
    expect(() => loadRecallConfig({ JUNE_RECALL_WEIGHTS: weights })).toThrow(/JUNE_RECALL_WEIGHTS/);
  },
);

test.each([
  ["JUNE_MEMORY_TOKENS", "0"],
  ["JUNE_MEMORY_TOKENS", "1.5"],
  ["JUNE_RECALL_HALF_LIFE_DAYS", "0"],
  ["JUNE_RECALL_HALF_LIFE_DAYS", "x"],
  ["JUNE_MEMORY_MIN_RELEVANCE", "-0.1"],
  ["JUNE_MEMORY_MIN_RELEVANCE", "1.5"],
  ["JUNE_MEMORY_MIN_RELEVANCE", "high"],
])("%s=%s fails naming the variable without echoing the value", (name, value) => {
  expect(() => loadRecallConfig({ [name]: value })).toThrow(`Invalid configuration: ${name}`);
});

test("blank values count as unset", () => {
  const blank = {
    JUNE_MEMORY_TOKENS: "",
    JUNE_RECALL_WEIGHTS: "",
    JUNE_RECALL_HALF_LIFE_DAYS: "",
    JUNE_MEMORY_MIN_RELEVANCE: "",
  };

  expect(loadRecallConfig(blank)).toEqual(loadRecallConfig({}));
});
