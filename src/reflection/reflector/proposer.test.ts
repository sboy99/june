import { expect, test } from "bun:test";

import type { Memory } from "@june/core";

import type { ReflectionOutput } from "../reflection-output.ts";
import { ReflectionProposer } from "./proposer.ts";
import type { OpContext } from "./types.ts";

const proposal = (content: string, supportingTurns: string[]) => ({
  content,
  importance: 0.5,
  confidence: 0.8,
  supportingTurns,
  target: "",
});
const target = { id: "mem1" } as Memory;
const ctx = (overrides: Partial<OpContext> = {}): OpContext => ({
  key: "K",
  runId: "run1",
  turnIds: ["u1", "u2"],
  userModel: null,
  memories: [target],
  hasCorrection: false,
  ...overrides,
});
const output = (overrides: Partial<ReflectionOutput> = {}): ReflectionOutput =>
  ({ facts: [], lessons: [], userModel: null, corrections: [], ...overrides }) as ReflectionOutput;

const proposer = new ReflectionProposer({ agent: { reflect: async () => output() } });

test("maps supporting turn refs to Turn ids and drops unknown ones", async () => {
  const ops = await proposer.plan(output({ facts: [proposal("f", ["t2", "t9"])] as never }), ctx());

  const first = ops[0]!;
  expect(first.op === "add" && first.memory.provenance.supportingTurnIds).toEqual(["u2"]);
});

test("a correction supersedes its target only when the Window held a Correction", async () => {
  const corrections = [{ ...proposal("fixed", ["t1"]), target: "m1" }] as never;

  const without = await proposer.plan(output({ corrections }), ctx());
  const withCorrection = await proposer.plan(output({ corrections }), ctx({ hasCorrection: true }));

  expect(without).toHaveLength(0);
  expect(withCorrection[0]).toMatchObject({ op: "supersede", targetId: "mem1" });
});

test("the same output under the same key yields the same op keys", async () => {
  const out = output({ lessons: [proposal("l", ["t1"])] as never });

  const a = await proposer.plan(out, ctx());
  const b = await proposer.plan(out, ctx());

  expect(a[0]!.key).toBe(b[0]!.key);
  expect(a[0]!.key.startsWith("K:")).toBe(true);
});
