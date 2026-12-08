import { afterEach, expect, test } from "bun:test";
import type { Memory } from "@june/core";
import { LeaseLock } from "@june/jobs";
import { reflectionLockName } from "@june/reflection";
import { JuneDb, SqliteLockStore, SqliteMemoryRepository, SqliteMessageRepository, SqliteSessionRepository, SqliteUserRepository } from "@june/store";
import { createLifecycle } from "./lifecycle.ts";

const NOW = Date.parse("2026-06-01T00:00:00.000Z");
const VERSION = { model: "fake", dim: 2 };

const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

const memory = (id: string, overrides: Partial<Memory> = {}): Memory => ({
  id,
  userId: "local",
  kind: "semantic",
  content: `content ${id}`,
  importance: 0.5,
  confidence: 0.9,
  provenance: { source: "extraction", turnId: "turn", traceId: "t0" },
  supersededBy: null,
  createdAt: "2026-05-01T00:00:00.000Z",
  expiresAt: null,
  lastRecalledAt: null,
  ...overrides,
});

async function setup() {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  await new SqliteUserRepository(db).upsert("local", "2026-01-01T00:00:00.000Z");
  await new SqliteSessionRepository(db).insert({ id: "s1", userId: "local", channel: "api", createdAt: "2026-01-01T00:00:00.000Z" });
  await new SqliteMessageRepository(db).insert({
    id: "u1", sessionId: "s1", userId: "local", role: "user", content: "hi", kind: "chat", redactions: [], partial: false, traceId: "t", createdAt: "2026-01-01T00:00:00.000Z",
  });
  const repo = new SqliteMemoryRepository(db);
  await repo.setActiveVersion(VERSION);
  const put = (m: Memory, v: number[]) => repo.insertWithVectors(m, [{ version: VERSION, embedding: new Float32Array(v) }]);
  await put(memory("old", { createdAt: "2026-04-01T00:00:00.000Z" }), [1, 0]);
  await put(memory("new"), [1, 0]);
  await put(memory("stale", { expiresAt: "2026-05-15T00:00:00.000Z" }), [0, 1]);
  const lock = new LeaseLock(new SqliteLockStore(db), "w1", { leaseMs: 30_000, clock: () => NOW });
  return { db, repo, lock, lifecycle: createLifecycle({ db, lock, clock: () => NOW }) };
}

test("against the real store, a dry run reports what the nightly sweep then does", async () => {
  const { repo, lifecycle } = await setup();

  const dry = await lifecycle.sweepAll({ dryRun: true });
  expect(await repo.findById("local", "stale")).not.toBeNull();
  const applied = await lifecycle.sweepAll({ dryRun: false });

  expect(applied).toEqual(dry);
  expect(applied[0]?.expired.map((e) => e.memoryId)).toEqual(["stale"]);
  expect(applied[0]?.superseded.map((s) => [s.memoryId, s.keptId])).toEqual([["old", "new"]]);
  expect(await repo.findById("local", "stale")).toBeNull();
  expect((await repo.findById("local", "old"))?.supersededBy).toBe("new");
  expect((await repo.findById("local", "new"))?.importance).toBe(0.5);
});

test("a user whose Reflection holds the lock is skipped, not failed", async () => {
  const { lifecycle, db } = await setup();
  const other = new LeaseLock(new SqliteLockStore(db), "w2", { leaseMs: 30_000, clock: () => NOW });
  await other.tryAcquire(reflectionLockName("local"));

  expect(await lifecycle.sweepAll({ dryRun: false })).toEqual([]);
});
