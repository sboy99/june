import { afterEach, beforeEach, expect, test } from "bun:test";

import { fakeClock, fakeIds } from "@june/core";
import type { EmbeddingVersion, Envelope, IEmbedder, Memory } from "@june/core";
import { FakeEmbedder } from "@june/gateway";
import { LeaseLock } from "@june/jobs";
import { JuneDb, SqliteAuditLog, SqliteLockStore, SqliteMemoryRepository } from "@june/store";

import { buildSweeps } from "./build-sweeps.ts";
import { createReindex } from "./reindex.ts";

const OLD: EmbeddingVersion = { model: "fake", dim: 8 };
const NEW: EmbeddingVersion = { model: "fake-v2", dim: 16 };
const ENVELOPE: Envelope = { userId: "u", sessionId: "s", traceId: "t", principal: "scheduler" };
const clock = fakeClock();
const unembedded: Memory = {
  id: "m1",
  userId: "u",
  kind: "semantic",
  content: "The user's name is Sboy.",
  importance: 0.8,
  confidence: 1,
  provenance: { source: "extraction", turnId: "turn", traceId: "trace" },
  supersededBy: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  expiresAt: null,
  lastRecalledAt: null,
};

let db: JuneDb;
let repo: SqliteMemoryRepository;
beforeEach(async () => {
  db = JuneDb.open(":memory:");
  repo = new SqliteMemoryRepository(db);
  await repo.setActiveVersion(OLD);
  await repo.insertWithVectors(unembedded, []);
});
afterEach(() => db.close());

const reindexWith = (embedder: IEmbedder, owner: string) =>
  createReindex(
    { embedder, wantedVersion: NEW },
    {
      db,
      audit: new SqliteAuditLog(db),
      queue: undefined as never,
      lock: new LeaseLock(new SqliteLockStore(db), owner, { clock, leaseMs: 60_000 }),
      clock,
    },
  );

test("a backfill batch in flight across a version switch leaves no vector under the old version", async () => {
  const requested = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  const slow: IEmbedder = {
    embed: async (texts, version) => {
      requested.resolve();
      await answer.promise;
      return new FakeEmbedder().embed(texts, version);
    },
  };
  const backfilled = reindexWith(slow, "sweeping").backfill();
  await requested.promise;

  await reindexWith(new FakeEmbedder(), "reindexing").reindexer.run(NEW, ENVELOPE);
  answer.resolve();

  expect(await backfilled).toBe(0);
  expect(await repo.getActiveVersion()).toEqual(NEW);
  expect(db.rows("memory_vec_8")).toHaveLength(0);
  expect(db.rows("memory_vec_16")).toHaveLength(1);
});

test("a failing backfill sweep does not reject, so the poll loop goes on", async () => {
  const rejecting: IEmbedder = { embed: async () => Promise.reject(new Error("DEGRADED")) };
  const reindex = reindexWith(rejecting, "sweeping");
  const sweeps = buildSweeps(
    { reindex },
    db,
    new LeaseLock(new SqliteLockStore(db), "w", { clock, leaseMs: 60_000 }),
    clock,
    fakeIds(),
  );

  for (const sweep of sweeps) await sweep();

  expect(await repo.listMissingVectors(OLD, 10)).toHaveLength(1);
});
