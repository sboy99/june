import { afterEach, beforeEach, expect, test } from "bun:test";

import { createMemoryWrite } from "@app/api/shared/memory.ts";
import { loadMemoryWriteConfig } from "@june/config";
import { fakeClock, fakeIds } from "@june/core";
import type { EmbeddingVersion, Envelope, IEmbedder, MemoryOp } from "@june/core";
import { InProcessEventBus } from "@june/events";
import { FakeEmbedder } from "@june/gateway";
import { LeaseLock } from "@june/jobs";
import { Reindexer } from "@june/memory";
import { JuneDb, SqliteAuditLog, SqliteLockStore, SqliteMemoryRepository } from "@june/store";

const OLD: EmbeddingVersion = { model: "fake", dim: 8 };
const NEW: EmbeddingVersion = { model: "fake-v2", dim: 16 };
const ENVELOPE: Envelope = { userId: "u", sessionId: "s", traceId: "t", principal: "user" };
const clock = fakeClock();

const TAUGHT: MemoryOp = {
  op: "add",
  memory: {
    kind: "semantic",
    content: "The user's name is Sboy.",
    importance: 0.8,
    confidence: 1,
    provenance: { source: "extraction", turnId: "turn", traceId: "t" },
  },
};

let db: JuneDb;
let repo: SqliteMemoryRepository;
beforeEach(async () => {
  db = JuneDb.open(":memory:");
  repo = new SqliteMemoryRepository(db);
  await repo.setActiveVersion(OLD);
});
afterEach(() => db.close());

const writer = (embedder: IEmbedder, wantedVersion: EmbeddingVersion) =>
  createMemoryWrite({
    repo,
    embedder,
    wantedVersion,
    audit: new SqliteAuditLog(db),
    events: new InProcessEventBus(),
    config: loadMemoryWriteConfig({}),
    clock,
    ids: fakeIds(),
  }).writer;

const reindexer = () =>
  new Reindexer({
    repo,
    embedder: new FakeEmbedder(),
    lock: new LeaseLock(new SqliteLockStore(db), "reindexing", { clock, leaseMs: 60_000 }),
    audit: new SqliteAuditLog(db),
    clock,
  });

/** A `FakeEmbedder` that answers only once `release` is called. */
function heldEmbedder() {
  const requested = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  const embedder: IEmbedder = {
    embed: async (texts, version) => {
      requested.resolve();
      await answer.promise;
      return new FakeEmbedder().embed(texts, version);
    },
  };
  return { embedder, requested: requested.promise, release: () => answer.resolve() };
}

/** One write whose embedding is in flight while a re-index switches from OLD to NEW. */
async function writeAcrossSwitch(wantedVersion: EmbeddingVersion): Promise<void> {
  const held = heldEmbedder();
  const written = writer(held.embedder, wantedVersion).apply([TAUGHT], ENVELOPE);
  await held.requested;
  await reindexer().run(NEW, ENVELOPE);
  held.release();
  await written;
}

test("a dual write in flight across a version switch keeps only the new version's vector", async () => {
  await writeAcrossSwitch(NEW);

  expect(db.rows("memory_vec_8")).toHaveLength(0);
  expect(db.rows("memory_vec_16")).toHaveLength(1);
});

test("an old-version write in flight across a switch is stored without a vector", async () => {
  await writeAcrossSwitch(OLD);

  expect(db.rows("memory_vec_8")).toHaveLength(0);
  expect(await repo.listMissingVectors(NEW, 10)).toHaveLength(1);
});
