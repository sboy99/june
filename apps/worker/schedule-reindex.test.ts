import { afterEach, beforeEach, expect, test } from "bun:test";

import { fakeClock, fakeIds, REINDEX_JOB } from "@june/core";
import type { EmbeddingVersion, Memory } from "@june/core";
import { FakeEmbedder } from "@june/gateway";
import { JobQueue, LeaseLock } from "@june/jobs";
import { MemoryIndex, Reindexer, scheduleReindex } from "@june/memory";
import { JuneDb, SqliteJobStore, SqliteLockStore, SqliteMemoryRepository } from "@june/store";

const OLD: EmbeddingVersion = { model: "old", dim: 8 };
const NEW: EmbeddingVersion = { model: "new", dim: 16 };
const ENVELOPE = {
  userId: "system",
  sessionId: "worker:start",
  traceId: "t",
  principal: "scheduler",
} as const;

let db: JuneDb;
let repo: SqliteMemoryRepository;
let queue: JobQueue;
let reindexer: Reindexer;
beforeEach(() => {
  db = JuneDb.open(":memory:");
  repo = new SqliteMemoryRepository(db);
  queue = new JobQueue(new SqliteJobStore(db), {
    clock: fakeClock(),
    ids: fakeIds(),
    leaseMs: 1000,
  });
  reindexer = new Reindexer({
    clock: fakeClock(),
    repo,
    index: new MemoryIndex({
      repo,
      embedder: new FakeEmbedder(),
      versions: { get: async () => null },
      wantedVersion: null,
    }),
    lock: new LeaseLock(new SqliteLockStore(db), "w", { clock: fakeClock(), leaseMs: 1000 }),
    audit: { append: async () => {} },
  });
});
afterEach(() => db.close());

const deps = () => ({ clock: fakeClock(), repo, queue, reindexer });

const memory: Memory = {
  id: "m1",
  userId: "u",
  kind: "semantic",
  content: "likes tea",
  importance: 0.5,
  confidence: 0.9,
  provenance: { source: "extraction", turnId: "t", traceId: "t" },
  supersededBy: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  expiresAt: null,
  lastRecalledAt: null,
};

test("a fresh install makes the wanted version active at once, with no job", async () => {
  expect(await scheduleReindex(deps(), NEW, ENVELOPE)).toBe("switched");

  expect(await repo.getActiveVersion()).toEqual(NEW);
  expect(await queue.claim()).toBeNull();
});

test("does nothing when the wanted version is already active", async () => {
  await repo.setActiveVersion(NEW);

  expect(await scheduleReindex(deps(), NEW, ENVELOPE)).toBe("current");
  expect(await queue.claim()).toBeNull();
});

test("enqueues a memory.reindex job when the active version differs", async () => {
  await repo.setActiveVersion(OLD);

  expect(await scheduleReindex(deps(), NEW, ENVELOPE)).toBe("enqueued");

  const job = await queue.claim();
  expect(job?.kind).toBe(REINDEX_JOB);
  expect(job?.id).toBe("memory.reindex:new@16");
  expect(JSON.parse(job!.payload)).toEqual({ version: "new@16" });
  expect(await repo.getActiveVersion()).toEqual(OLD);
});

test("with no active version but Memories that lack the wanted vector, enqueues", async () => {
  const [embedding] = await new FakeEmbedder().embed([memory.content], OLD);
  await repo.insertWithVectors(memory, [{ version: OLD, embedding: embedding! }]);

  expect(await scheduleReindex(deps(), NEW, ENVELOPE)).toBe("enqueued");
});

test("a second start-up while the job is pending does not enqueue another", async () => {
  await repo.setActiveVersion(OLD);

  await scheduleReindex(deps(), NEW, ENVELOPE);
  await scheduleReindex(deps(), NEW, ENVELOPE);

  expect(await queue.claim()).not.toBeNull();
  expect(await queue.claim()).toBeNull();
});
