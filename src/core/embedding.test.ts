import { expect, test } from "bun:test";

import {
  embeddingCacheKey,
  embeddingVersionKey,
  parseEmbeddingVersion,
  TURN_EXTRACT_JOB,
} from "@june/core";

test("an Embedding version's canonical form is model@dim", () => {
  expect(embeddingVersionKey({ model: "text-embedding-3-small", dim: 1536 })).toBe(
    "text-embedding-3-small@1536",
  );
});

test("a cached vector is keyed by its Embedding version and text, so a new version never reuses it", () => {
  const v1 = { model: "m", dim: 2 };

  expect(embeddingCacheKey(v1, "hi")).toBe(embeddingCacheKey({ ...v1 }, "hi"));
  expect(embeddingCacheKey(v1, "hi")).not.toBe(embeddingCacheKey({ model: "m", dim: 3 }, "hi"));
  expect(embeddingCacheKey(v1, "a\nb")).not.toBe(embeddingCacheKey(v1, "a"));
});

test("a canonical form parses back, splitting at the last @", () => {
  expect(parseEmbeddingVersion("org@team/model@768")).toEqual({
    model: "org@team/model",
    dim: 768,
  });
});

test("text that is not model@positive-integer does not parse", () => {
  for (const bad of ["model", "@768", "model@", "model@0", "model@-3", "model@1.5", "model@12a"]) {
    expect(parseEmbeddingVersion(bad)).toBeNull();
  }
});

test("the Extraction job kind is memory.extract", () => {
  expect(TURN_EXTRACT_JOB).toBe("memory.extract");
});
