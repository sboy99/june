import { expect, test } from "bun:test";
import { embeddingVersionKey, parseEmbeddingVersion, TURN_EXTRACT_JOB } from "@june/core";

test("an Embedding version's canonical form is model@dim", () => {
  expect(embeddingVersionKey({ model: "text-embedding-3-small", dim: 1536 })).toBe("text-embedding-3-small@1536");
});

test("a canonical form parses back, splitting at the last @", () => {
  expect(parseEmbeddingVersion("org@team/model@768")).toEqual({ model: "org@team/model", dim: 768 });
});

test("text that is not model@positive-integer does not parse", () => {
  for (const bad of ["model", "@768", "model@", "model@0", "model@-3", "model@1.5", "model@12a"]) {
    expect(parseEmbeddingVersion(bad)).toBeNull();
  }
});

test("the Extraction job kind is memory.extract", () => {
  expect(TURN_EXTRACT_JOB).toBe("memory.extract");
});
