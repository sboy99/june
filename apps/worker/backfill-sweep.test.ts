import { afterEach, beforeEach, expect, test } from "bun:test";

import { fakeClock, fakeIds } from "@june/core";
import type { EmbeddingVersion, IEmbedder, Memory } from "@june/core";
import { FakeEmbedder } from "@june/gateway";
import { LeaseLock } from "@june/jobs";
import { JuneDb, SqliteAuditLog, SqliteLockStore, SqliteMemoryRepository } from "@june/store";

import { buildSweeps } from "./build-sweeps.ts";
import { createReindex } from "./reindex.ts";

const VERSION: EmbeddingVersion = { model: "fake", dim: 8 };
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
  await repo.setActiveVersion(VERSION);
  await repo.insertWithVectors(unembedded, []);
});
afterEach(() => db.close());

async function sweepOnce(embedder: IEmbedder): Promise<void> {
  const lock = new LeaseLock(new SqliteLockStore(db), "w", { clock, leaseMs: 60_000 });
  const reindex = createReindex(
    { embedder, wantedVersion: VERSION },
    { db, audit: new SqliteAuditLog(db), queue: undefined as never, lock, clock },
  );
  for (const sweep of buildSweeps({ reindex }, db, lock, clock, fakeIds())) await sweep();
}

test("the sweep backfills the vectors the outage left out", async () => {
  await sweepOnce(new FakeEmbedder());

  expect(await repo.listMissingVectors(VERSION, 10)).toEqual([]);
});

test("a failing backfill sweep does not reject, so the poll loop goes on", async () => {
  await sweepOnce({ embed: async () => Promise.reject(new Error("DEGRADED")) });

  expect(await repo.listMissingVectors(VERSION, 10)).toHaveLength(1);
});
