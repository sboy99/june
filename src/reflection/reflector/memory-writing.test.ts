import { expect, test } from "bun:test";

import type { Envelope, Feedback, MemoryOp } from "@june/core";
import { fakeClock } from "@june/core";

import { ReflectionMemoryWriter } from "./memory-writing.ts";
import type { KeyedOp } from "./types.ts";

const ENVELOPE = { userId: "local", traceId: "t" } as unknown as Envelope;
const add = (key: string): KeyedOp => ({
  op: "add",
  key,
  memory: {
    kind: "semantic",
    content: key,
    importance: 0.5,
    confidence: 0.5,
    provenance: { source: "reflection", turnId: null, traceId: "k" },
  },
});
const fb = (kind: Feedback["kind"]): Feedback => ({ kind }) as Feedback;

function setup(doneKeys: string[] = []) {
  const applied: MemoryOp[][] = [];
  const moves: Array<[string, number, string]> = [];
  const writer = new ReflectionMemoryWriter({
    memory: { listOpsByTrace: async () => doneKeys.map((opKey) => ({ opKey })) as never },
    writer: {
      apply: async (ops: readonly MemoryOp[]) => {
        applied.push([...ops]);
        return ops.map((_, i) => ({ status: "written", memory: { id: `new${i}` } }) as never);
      },
    } as never,
    rapport: {
      delta: 0.1,
      affect: {
        moveRapport: async (u: string, step: number, k: string) => void moves.push([u, step, k]),
      } as never,
    },
    clock: fakeClock(0),
  });
  return { writer, applied, moves };
}

test("skips ops whose key already has a row", async () => {
  const { writer, applied } = setup(["a"]);

  const diff = await writer.write([add("a"), add("b")], "local", "k", ENVELOPE);

  expect(applied[0]).toHaveLength(1);
  expect(diff.added).toEqual(["new0"]);
});

test("returns an empty diff and does not call the writer when every op was applied", async () => {
  const { writer, applied } = setup(["a"]);

  const diff = await writer.write([add("a")], "local", "k", ENVELOPE);

  expect(applied).toHaveLength(0);
  expect(diff).toEqual({ added: [], superseded: [], forgotten: [] });
});

test("moves rapport down when negative Feedback outnumbers positive", async () => {
  const { writer, moves } = setup();

  await writer.moveRapport("local", "k", [fb("thumbs_down"), fb("correction"), fb("thumbs_up")]);

  expect(moves).toEqual([["local", -0.1, "k"]]);
});

test("leaves rapport alone without Feedback", async () => {
  const { writer, moves } = setup();

  await writer.moveRapport("local", "k", []);

  expect(moves).toHaveLength(0);
});
