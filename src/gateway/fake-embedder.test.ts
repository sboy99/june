import { expect, test } from "bun:test";

import { FakeEmbedder } from "./fake-embedder.ts";

const version = { model: "fake", dim: 64 };

function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += (a[i] ?? 0) * (b[i] ?? 0);
  return dot;
}

test("gives identical vectors for identical text", async () => {
  const embedder = new FakeEmbedder();
  const [a, b] = await embedder.embed(["I like green tea", "I like green tea"], version);
  expect(a).toEqual(b!);
});

test("returns one unit vector of the version's dimension per text, in order", async () => {
  const vectors = await new FakeEmbedder().embed(["one", "two", "three"], {
    model: "fake",
    dim: 16,
  });
  expect(vectors).toHaveLength(3);
  for (const v of vectors) {
    expect(v).toHaveLength(16);
    expect(cosine(v, v)).toBeCloseTo(1, 5);
  }
});

test("places overlapping text closer than unrelated text", async () => {
  const [base, overlap, unrelated] = await new FakeEmbedder().embed(
    ["the user likes green tea", "the user likes black tea", "deploy kubernetes cluster tomorrow"],
    version,
  );
  expect(cosine(base!, overlap!)).toBeGreaterThan(cosine(base!, unrelated!));
});

test("ignores case and punctuation", async () => {
  const [a, b] = await new FakeEmbedder().embed(["Green tea!", "green TEA"], version);
  expect(a).toEqual(b!);
});

test("gives a unit vector for text with no words", async () => {
  const [v] = await new FakeEmbedder().embed(["?!"], version);
  expect(cosine(v!, v!)).toBeCloseTo(1, 5);
});

test("returns nothing for no texts", async () => {
  expect(await new FakeEmbedder().embed([], version)).toEqual([]);
});
