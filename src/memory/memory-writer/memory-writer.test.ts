import { expect, test } from "bun:test";

import type { Envelope, MemoryOp, MemoryOpResult } from "@june/core";

import { MemoryWriter } from "./memory-writer.ts";
import type { MemoryWriterDeps } from "./types.ts";

const envelope: Envelope = { userId: "u1", sessionId: "s", traceId: "t", principal: "user" };
const provenance = { source: "user", turnId: null, traceId: "t" } as const;
const op = (content: string): MemoryOp => ({
  op: "add",
  memory: { kind: "semantic", content, importance: 0.5, confidence: 0.9, provenance },
});

test("coordinates check, embed, apply and announce in order, one result per op", async () => {
  const log: string[] = [];
  const deps = {
    clock: { now: () => new Date("2026-01-01T00:00:00Z") },
  } as unknown as MemoryWriterDeps;
  const writer = new MemoryWriter(deps, {
    checker: {
      check: async (o) => {
        log.push("check");
        return { op: o, content: "c", embedding: { vectors: [] } };
      },
    },
    embedder: {
      embed: async (checked) => {
        log.push(`embed:${checked.length}`);
        return checked;
      },
    },
    applier: {
      apply: async (_item, _env, now) => {
        log.push(`apply@${now}`);
        return { result: { status: "forgotten", memoryId: "m" }, memoryId: "m", contentHash: null };
      },
    },
    announcer: {
      announce: async () => void log.push("announce"),
    },
  });

  const results: readonly MemoryOpResult[] = await writer.apply([op("a"), op("b")], envelope);

  expect(results).toEqual([
    { status: "forgotten", memoryId: "m" },
    { status: "forgotten", memoryId: "m" },
  ]);
  expect(log).toEqual([
    "check",
    "check",
    "embed:2",
    "apply@2026-01-01T00:00:00.000Z",
    "announce",
    "apply@2026-01-01T00:00:00.000Z",
    "announce",
  ]);
});

test("an embedder failure stores and announces nothing", async () => {
  const log: string[] = [];
  const deps = { clock: { now: () => new Date() } } as unknown as MemoryWriterDeps;
  const writer = new MemoryWriter(deps, {
    checker: { check: async (o) => ({ op: o, content: "c", embedding: { vectors: [] } }) },
    embedder: {
      embed: async () => {
        throw new Error("embed down");
      },
    },
    applier: { apply: async () => void log.push("apply") as never },
    announcer: { announce: async () => void log.push("announce") },
  });

  await expect(writer.apply([op("a")], envelope)).rejects.toThrow("embed down");
  expect(log).toEqual([]);
});
