import { expect, test } from "bun:test";

import type { EmbeddingVersion, IEmbedder, MemoryOp } from "@june/core";

import { OpEmbedder } from "./op-embedder.ts";
import type { Checked } from "./types.ts";

const wanted: EmbeddingVersion = { model: "new", dim: 2 };
const old: EmbeddingVersion = { model: "old", dim: 3 };

const provenance = { source: "user", turnId: null, traceId: "t" } as const;
const add = (content: string): MemoryOp => ({
  op: "add",
  memory: { kind: "semantic", content, importance: 0.5, confidence: 0.9, provenance },
});

function embedder(calls: { texts: readonly string[]; version: EmbeddingVersion }[]): IEmbedder {
  return {
    embed: async (texts, version) => {
      calls.push({ texts, version });
      return texts.map((t) => new Float32Array([t.length, version.dim]));
    },
  };
}

const allowed = (content: string): Checked => ({ op: add(content), content, vectors: [] });

test("embeds only allowed adds, once with the wanted version when none is active", async () => {
  const calls: { texts: readonly string[]; version: EmbeddingVersion }[] = [];
  const sut = new OpEmbedder({ getActiveVersion: async () => null }, embedder(calls), wanted);
  const denied: Checked = { op: add("bad"), denied: "no" };
  const forget: Checked = {
    op: { op: "forget", targetId: "m", provenance },
    content: "",
    vectors: [],
  };

  const result = await sut.embed([denied, allowed("ab"), forget, allowed("abc")]);

  expect(calls).toEqual([{ texts: ["ab", "abc"], version: wanted }]);
  expect(result[0]).toBe(denied);
  expect(result[2]).toBe(forget);
  expect((result[1] as unknown as { vectors: unknown[] }).vectors).toEqual([
    { version: wanted, embedding: new Float32Array([2, 2]) },
  ]);
});

test("embeds with the active and the wanted version while they differ", async () => {
  const calls: { texts: readonly string[]; version: EmbeddingVersion }[] = [];
  const sut = new OpEmbedder({ getActiveVersion: async () => old }, embedder(calls), wanted);

  const [item] = await sut.embed([allowed("ab")]);

  expect(calls.map((c) => c.version)).toEqual([old, wanted]);
  expect(
    (item as unknown as { vectors: { version: EmbeddingVersion }[] }).vectors.map((v) => v.version),
  ).toEqual([old, wanted]);
});

test("does not call the embedder when nothing is to be embedded", async () => {
  const calls: { texts: readonly string[]; version: EmbeddingVersion }[] = [];
  const sut = new OpEmbedder({ getActiveVersion: async () => null }, embedder(calls), wanted);
  const denied: Checked = { op: add("bad"), denied: "no" };

  expect(await sut.embed([denied])).toEqual([denied]);
  expect(calls).toHaveLength(0);
});
