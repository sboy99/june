import { expect, test } from "bun:test";

import type { Envelope, IMemoryRepository, Memory, MemoryOp, MemoryOpRecord } from "@june/core";

import type { TtlPolicy } from "../ttl-policy.ts";
import { OpApplier } from "./op-applier.ts";
import { type Checked, MEMORY_NOT_FOUND } from "./types.ts";

const envelope: Envelope = { userId: "u1", sessionId: "s", traceId: "t", principal: "user" };
const NOW = "2026-01-01T00:00:00.000Z";
const provenance = { source: "user", turnId: null, traceId: "t" } as const;
const newMemory = {
  kind: "semantic",
  content: "likes tea",
  importance: 0.5,
  confidence: 0.9,
  provenance,
} as const;

const stored = (over: Partial<Memory> = {}): Memory => ({
  id: "m1",
  userId: "u1",
  kind: "semantic",
  content: "old",
  importance: 0.5,
  confidence: 0.9,
  provenance,
  supersededBy: null,
  createdAt: NOW,
  expiresAt: null,
  lastRecalledAt: null,
  ...over,
});

interface Calls {
  inserted: { memory: Memory; supersedes?: string; op: MemoryOpRecord }[];
  appended: MemoryOpRecord[];
  deleted: MemoryOpRecord[];
}

function setup(found: Memory | null, deletes = true) {
  const calls: Calls = { inserted: [], appended: [], deleted: [] };
  let n = 0;
  const repo = {
    findById: async () => found,
    insertWithVectors: async (
      memory: Memory,
      _v: unknown,
      opts: { supersedes?: string; op: MemoryOpRecord },
    ) => void calls.inserted.push({ memory, ...opts }),
    appendOp: async (op: MemoryOpRecord) => void calls.appended.push(op),
    hardDelete: async (_u: string, _m: string, op: MemoryOpRecord) => {
      calls.deleted.push(op);
      return deletes;
    },
  } as unknown as IMemoryRepository;
  const ttl = { expiresAt: () => "later" } as unknown as TtlPolicy;
  const sut = new OpApplier(repo, ttl, { next: () => `id${++n}` } as never, {
    add: async (memory, _embedding, atomic) => repo.insertWithVectors(memory, [], atomic),
  });
  return { sut, calls };
}

const allowed = (op: MemoryOp): Checked => ({
  op,
  content: "likes tea",
  embedding: { vectors: [] },
});

test("writes an add with its op row in one insert", async () => {
  const { sut, calls } = setup(null);

  const outcome = await sut.apply(allowed({ op: "add", memory: newMemory }), envelope, NOW);

  expect(outcome.result).toMatchObject({
    status: "written",
    memory: { id: "id1", expiresAt: "later" },
  });
  expect(calls.inserted[0]?.op).toMatchObject({ verdict: "written", op: "add", memoryId: "id1" });
  expect(calls.inserted[0]?.supersedes).toBeUndefined();
});

test("a supersede of a live Memory records the target it replaces", async () => {
  const { sut, calls } = setup(stored());

  await sut.apply(allowed({ op: "supersede", targetId: "m1", memory: newMemory }), envelope, NOW);

  expect(calls.inserted[0]?.supersedes).toBe("m1");
});

test.each([
  ["unknown", null],
  ["already superseded", stored({ supersededBy: "m2" })],
])("denies a supersede of a target that is %s", async (_name, target) => {
  const { sut, calls } = setup(target);

  const outcome = await sut.apply(
    allowed({ op: "supersede", targetId: "m1", memory: newMemory }),
    envelope,
    NOW,
  );

  expect(outcome.result).toEqual({ status: "denied", reason: MEMORY_NOT_FOUND });
  expect(calls.inserted).toHaveLength(0);
  expect(calls.appended).toHaveLength(1);
});

test("a gate-denied op appends only its op row", async () => {
  const { sut, calls } = setup(null);

  const outcome = await sut.apply(
    { op: { op: "add", memory: newMemory }, denied: "pii" },
    envelope,
    NOW,
  );

  expect(outcome.result).toEqual({ status: "denied", reason: "pii" });
  expect(calls.appended[0]).toMatchObject({ verdict: "denied", reason: "pii" });
  expect(calls.inserted).toHaveLength(0);
});

test("forgets an existing Memory and hashes its content", async () => {
  const { sut, calls } = setup(stored());
  const forget: MemoryOp = { op: "forget", targetId: "m1", provenance };

  const outcome = await sut.apply(allowed(forget), envelope, NOW);

  expect(outcome.result).toEqual({ status: "forgotten", memoryId: "m1" });
  expect(outcome.contentHash).toMatch(/^[0-9a-f]{64}$/);
  expect(calls.deleted).toHaveLength(1);
});

test("denies a forget of an unknown Memory, or one deleted meanwhile", async () => {
  const forget: MemoryOp = { op: "forget", targetId: "m1", provenance };

  const unknown = await setup(null).sut.apply(allowed(forget), envelope, NOW);
  const raced = await setup(stored(), false).sut.apply(allowed(forget), envelope, NOW);

  expect(unknown.result).toEqual({ status: "denied", reason: MEMORY_NOT_FOUND });
  expect(raced.result).toEqual({ status: "denied", reason: MEMORY_NOT_FOUND });
});
