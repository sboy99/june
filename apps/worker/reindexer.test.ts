import { afterEach, beforeEach, expect, test } from "bun:test";

import { fakeClock } from "@june/core";
import type { AuditEntry, EmbeddingVersion, Envelope, IEmbedder, Memory } from "@june/core";
import { FakeEmbedder } from "@june/gateway";
import { LeaseLock } from "@june/jobs";
import { MemoryIndex, REINDEX_LOCK, ReindexBusy, Reindexer } from "@june/memory";
import { JuneDb, SqliteLockStore, SqliteMemoryRepository } from "@june/store";

const OLD: EmbeddingVersion = { model: "old", dim: 8 };
const NEW: EmbeddingVersion = { model: "new", dim: 16 };
const ENVELOPE: Envelope = {
  userId: "system",
  sessionId: "job:1",
  traceId: "t1",
  principal: "scheduler",
};

let db: JuneDb;
let repo: SqliteMemoryRepository;
let audit: AuditEntry[];
beforeEach(() => {
  db = JuneDb.open(":memory:");
  repo = new SqliteMemoryRepository(db);
  audit = [];
});
afterEach(() => db.close());

const memory = (id: string): Memory => ({
  id,
  userId: "u",
  kind: "semantic",
  content: `fact number ${id}`,
  importance: 0.5,
  confidence: 0.9,
  provenance: { source: "extraction", turnId: "turn", traceId: "trace" },
  supersededBy: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  expiresAt: null,
  lastRecalledAt: null,
});

async function seed(count: number, version: EmbeddingVersion = OLD): Promise<void> {
  const embedder = new FakeEmbedder();
  for (let i = 0; i < count; i++) {
    const m = memory(`m${i}`);
    const [embedding] = await embedder.embed([m.content], version);
    await repo.insertWithVectors(m, [{ version, embedding: embedding! }]);
  }
  await repo.setActiveVersion(version);
}

function reindexer(
  options: { embedder?: IEmbedder; owner?: string; batchSize?: number } = {},
): Reindexer {
  return new Reindexer({
    clock: fakeClock(),
    repo,
    index: new MemoryIndex({
      repo,
      embedder: options.embedder ?? new FakeEmbedder(),
      versions: { get: async () => null },
      wantedVersion: null,
    }),
    lock: new LeaseLock(new SqliteLockStore(db), options.owner ?? "a", {
      clock: fakeClock(),
      leaseMs: 60_000,
    }),
    audit: { append: async (entry) => void audit.push(entry) },
    batchSize: options.batchSize ?? 2,
  });
}

const missing = async (v: EmbeddingVersion) => (await repo.listMissingVectors(v, 100)).length;

test("embeds every Memory in batches, switches the active version and drops old vectors", async () => {
  await seed(5);

  const result = await reindexer().run(NEW, ENVELOPE);

  expect(result).toEqual({ status: "switched", embedded: 5 });
  expect(await repo.getActiveVersion()).toEqual(NEW);
  expect(await missing(NEW)).toBe(0);
  expect(await missing(OLD)).toBe(5);
});

test("a fresh install switches at once and audits it", async () => {
  expect(await reindexer().run(NEW, ENVELOPE)).toEqual({ status: "switched", embedded: 0 });

  expect(await repo.getActiveVersion()).toEqual(NEW);
  expect(audit.map((a) => a.action)).toEqual(["memory.reindexed"]);
});

test("does nothing when the target is already active", async () => {
  await seed(2, NEW);

  expect(await reindexer().run(NEW, ENVELOPE)).toEqual({ status: "current", embedded: 0 });
  expect(audit).toEqual([]);
});

test("does not switch while a Memory still lacks the target vector", async () => {
  await seed(3);
  const r = reindexer({ batchSize: 2 });

  expect(await r.embedBatch(NEW)).toBe(2);
  expect(await repo.getActiveVersion()).toEqual(OLD);
  expect(await r.embedBatch(NEW)).toBe(1);
  expect(await r.embedBatch(NEW)).toBe(0);
});

test("a crashed re-index resumes with only the Memories still missing", async () => {
  await seed(5);
  let calls = 0;
  const flaky: IEmbedder = {
    embed: async (texts, version) => {
      calls += 1;
      if (calls === 2) throw new Error("embedder down");
      return new FakeEmbedder().embed(texts, version);
    },
  };

  await expect(reindexer({ embedder: flaky }).run(NEW, ENVELOPE)).rejects.toThrow("embedder down");
  expect(await missing(NEW)).toBe(3);
  expect(await repo.getActiveVersion()).toEqual(OLD);

  const resumed = await reindexer({ owner: "b" }).run(NEW, ENVELOPE);
  expect(resumed).toEqual({ status: "switched", embedded: 3 });
});

test("a second re-index while the lock is held throws ReindexBusy and embeds nothing", async () => {
  await seed(2);
  const holder = new LeaseLock(new SqliteLockStore(db), "other", {
    clock: fakeClock(),
    leaseMs: 60_000,
  });
  await holder.tryAcquire(REINDEX_LOCK);

  await expect(reindexer().run(NEW, ENVELOPE)).rejects.toBeInstanceOf(ReindexBusy);
  expect(await missing(NEW)).toBe(2);
});

test("releases the lock after a run, so the next run can start", async () => {
  await seed(1);
  await reindexer({ owner: "a" }).run(NEW, ENVELOPE);

  expect(await reindexer({ owner: "b" }).run(NEW, ENVELOPE)).toEqual({
    status: "current",
    embedded: 0,
  });
});

test("the audit row records the switch by hash only", async () => {
  await seed(1);
  await reindexer().run(NEW, ENVELOPE);

  expect(audit).toHaveLength(1);
  expect(audit[0]).toMatchObject({ action: "memory.reindexed", envelope: ENVELOPE });
  expect(audit[0]?.payloadHash).toMatch(/^[0-9a-f]{64}$/);
});

test("handles the job payload and rejects a malformed one", async () => {
  await seed(1);
  const r = reindexer();

  await expect(r.handle(JSON.stringify({ version: "bad" }), ENVELOPE)).rejects.toThrow(
    "memory.reindex",
  );
  await r.handle(JSON.stringify({ version: "new@16" }), ENVELOPE);
  expect(await repo.getActiveVersion()).toEqual(NEW);
});
