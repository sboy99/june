import { expect, test } from "bun:test";

import type { EmbeddingVersion, EmbedRole, IEmbedder } from "../core/index.ts";
import { FakeEmbedder } from "./fake-embedder.ts";
import { QueryEmbeddingCache } from "./query-embedding-cache.ts";

const V1: EmbeddingVersion = { model: "fake-embed", dim: 8 };
const V2: EmbeddingVersion = { model: "fake-embed", dim: 16 };

class Counting implements IEmbedder {
  readonly calls: { texts: readonly string[]; role: EmbedRole | undefined }[] = [];
  private readonly inner = new FakeEmbedder();
  embed(
    texts: readonly string[],
    version: EmbeddingVersion,
    role?: EmbedRole,
  ): Promise<readonly Float32Array[]> {
    this.calls.push({ texts, role });
    return this.inner.embed(texts, version, role);
  }
}

test("a query embedded once (toolset selection) is served again from the cache (Recall), per version", async () => {
  const inner = new Counting();
  const cache = new QueryEmbeddingCache(inner);

  const [first] = await cache.embed(["browse the web", "earlier message"], V1, "query");
  const [again] = await cache.embed(["browse the web"], V1, "query");
  await cache.embed(["browse the web"], V2, "query");

  expect(again).toEqual(first!);
  expect(inner.calls.map((c) => c.texts)).toEqual([
    ["browse the web", "earlier message"],
    ["browse the web"],
  ]);
});

test("only the missing texts are embedded, and the order of the result follows the input", async () => {
  const inner = new Counting();
  const cache = new QueryEmbeddingCache(inner);
  await cache.embed(["b"], V1, "query");

  const vectors = await cache.embed(["a", "b", "c"], V1, "query");

  expect(inner.calls.at(-1)?.texts).toEqual(["a", "c"]);
  expect(vectors).toEqual(await new FakeEmbedder().embed(["a", "b", "c"], V1));
});

test("documents are never cached, and the cache holds a bounded number of queries", async () => {
  const inner = new Counting();
  const cache = new QueryEmbeddingCache(inner, 2);

  await cache.embed(["doc"], V1);
  await cache.embed(["doc"], V1);
  await cache.embed(["q1"], V1, "query");
  await cache.embed(["q2"], V1, "query");
  await cache.embed(["q3"], V1, "query");
  await cache.embed(["q1"], V1, "query");

  expect(inner.calls.map((c) => c.texts[0])).toEqual(["doc", "doc", "q1", "q2", "q3", "q1"]);
});

test("concurrent embeds of one query (Skill and tool matching in parallel) share a single call", async () => {
  const inner = new Counting();
  const cache = new QueryEmbeddingCache(inner);

  const [a, b] = await Promise.all([
    cache.embed(["write my report"], V1, "query"),
    cache.embed(["write my report"], V1, "query"),
  ]);

  expect(a).toEqual(b!);
  expect(inner.calls.map((c) => c.texts)).toEqual([["write my report"]]);
});

test("a failed embed is not cached", async () => {
  let fail = true;
  const inner: IEmbedder = {
    embed: async (texts, v) =>
      fail ? Promise.reject(new Error("down")) : new FakeEmbedder().embed(texts, v),
  };
  const cache = new QueryEmbeddingCache(inner);

  await expect(cache.embed(["q"], V1, "query")).rejects.toThrow("down");
  fail = false;

  expect(await cache.embed(["q"], V1, "query")).toHaveLength(1);
});
