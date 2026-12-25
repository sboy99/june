import { expect, test } from "bun:test";

import type { EmbeddingVersion, MemoryOp } from "@june/core";

import { NOT_EMBEDDED } from "../memory-index";
import { OpEmbedder } from "./op-embedder.ts";
import type { Checked } from "./types.ts";

const version: EmbeddingVersion = { model: "new", dim: 2 };

const provenance = { source: "user", turnId: null, traceId: "t" } as const;
const add = (content: string): MemoryOp => ({
  op: "add",
  memory: { kind: "semantic", content, importance: 0.5, confidence: 0.9, provenance },
});

function indexOf(calls: (readonly string[])[]) {
  return {
    embed: async (texts: readonly string[]) => {
      calls.push(texts);
      return texts.map((t) => ({
        vectors: [{ version, embedding: new Float32Array([t.length, 0]) }],
      }));
    },
  };
}

const allowed = (content: string): Checked => ({
  op: add(content),
  content,
  embedding: NOT_EMBEDDED,
});

test("embeds only allowed adds, in one call, and gives each its own embedding", async () => {
  const calls: (readonly string[])[] = [];
  const sut = new OpEmbedder(indexOf(calls));
  const denied: Checked = { op: add("bad"), denied: "no" };
  const forget: Checked = {
    op: { op: "forget", targetId: "m", provenance },
    content: "",
    embedding: NOT_EMBEDDED,
  };

  const result = await sut.embed([denied, allowed("ab"), forget, allowed("abc")]);

  expect(calls).toEqual([["ab", "abc"]]);
  expect(result[0]).toBe(denied);
  expect(result[2]).toBe(forget);
  expect(result[3]).toMatchObject({
    embedding: { vectors: [{ version, embedding: new Float32Array([3, 0]) }] },
  });
});

test("does not call the index when nothing is to be embedded", async () => {
  const calls: (readonly string[])[] = [];
  const sut = new OpEmbedder(indexOf(calls));
  const denied: Checked = { op: add("bad"), denied: "no" };

  expect(await sut.embed([denied])).toEqual([denied]);
  expect(calls).toHaveLength(0);
});
