import { expect, test } from "bun:test";

import type { Memory, MemoryOpRecord } from "@june/core";

import { MemoryUserDataSource } from "./memory-user-data-source.ts";

const memory = (id: string): Memory => ({
  id,
  userId: "me",
  kind: "semantic",
  content: `fact ${id}`,
  importance: 0.5,
  confidence: 0.9,
  provenance: { source: "user", turnId: null, traceId: "t" },
  supersededBy: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  expiresAt: null,
  lastRecalledAt: null,
});

const op = {
  id: "op1",
  userId: "me",
  memoryId: "m1",
  op: "add",
  verdict: "written",
  reason: null,
  source: "user",
  contentHash: "h",
  traceId: "t",
  opKey: null,
  createdAt: "2026-01-01T00:00:00.000Z",
} as const satisfies MemoryOpRecord;

function setup(remainingAfterForget: readonly Memory[] = []) {
  const calls: string[] = [];
  let stored: readonly Memory[] = [memory("m1"), memory("m2")];
  const source = new MemoryUserDataSource({
    admin: {
      forgetAll: async () => {
        calls.push("forgetAll");
        const removed = stored.length;
        stored = remainingAfterForget;
        return removed;
      },
    },
    repo: {
      listAll: async () => stored,
      listOps: async () => [op],
      deleteOps: async () => {
        calls.push("deleteOps");
        return 1;
      },
    },
    envelope: (userId) => ({
      userId,
      sessionId: "user-delete",
      traceId: "t".repeat(32),
      principal: "user",
    }),
  });
  return { source, calls };
}

test("export lists every Memory and op of the user, with no embedding field", async () => {
  const { source } = setup();

  const exported = await source.export("me");

  expect(exported).toEqual({ memories: [memory("m1"), memory("m2")], memory_ops: [op] });
  expect(JSON.stringify(exported)).not.toContain("embedding");
});

test("delete forgets through the admin first, then removes the ops, and counts both", async () => {
  const { source, calls } = setup();

  expect(await source.delete("me")).toBe(3);
  expect(calls).toEqual(["forgetAll", "deleteOps"]);
  expect(source.tables).toEqual(["memories", "memory_ops"]);
});

test("a Memory that survives the forget fails the delete instead of being left behind", async () => {
  const { source } = setup([memory("stuck")]);

  await expect(source.delete("me")).rejects.toThrow(/1 Memory/);
});
