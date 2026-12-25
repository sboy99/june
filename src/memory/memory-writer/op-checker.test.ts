import { expect, test } from "bun:test";

import type { Envelope, GuardInput, GuardVerdict, IGuard, MemoryOp } from "@june/core";

import { OpChecker } from "./op-checker.ts";

const envelope: Envelope = { userId: "u1", sessionId: "s", traceId: "t", principal: "user" };

const add: MemoryOp = {
  op: "add",
  memory: {
    kind: "semantic",
    content: "likes tea",
    importance: 0.5,
    confidence: 0.9,
    provenance: { source: "user", turnId: null, traceId: "t" },
  },
};

function gate(verdict: GuardVerdict, seen: GuardInput[] = []): IGuard {
  return {
    check: async (input) => {
      seen.push(input);
      return verdict;
    },
  };
}

test("keeps the content of an allowed op and starts it with no vectors", async () => {
  const seen: GuardInput[] = [];
  const checked = await new OpChecker(gate({ action: "allow" }, seen)).check(add, envelope);

  expect(checked).toEqual({ op: add, content: "likes tea", embedding: { vectors: [] } });
  expect(seen[0]).toMatchObject({ gate: 3, content: "likes tea", memoryOp: add });
});

test("stores the redacted content when Gate 3 redacts", async () => {
  const verdict: GuardVerdict = { action: "redact", content: "likes [x]", redactions: [] };
  const checked = await new OpChecker(gate(verdict)).check(add, envelope);

  expect(checked).toMatchObject({ content: "likes [x]" });
});

test.each(["deny", "ask"] as const)("denies an op when Gate 3 says %s", async (action) => {
  const checked = await new OpChecker(gate({ action, reason: "nope" })).check(add, envelope);

  expect(checked).toEqual({ op: add, denied: "nope" });
});

test("checks a forget with empty content", async () => {
  const forget: MemoryOp = {
    op: "forget",
    targetId: "m1",
    provenance: { source: "user", turnId: null, traceId: "t" },
  };
  const seen: GuardInput[] = [];
  await new OpChecker(gate({ action: "allow" }, seen)).check(forget, envelope);

  expect(seen[0]?.content).toBe("");
});
