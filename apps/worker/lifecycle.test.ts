import { afterEach, expect, test } from "bun:test";

import { fakeClock, fakeIds } from "@june/core";
import type { ISkillStore, Memory } from "@june/core";
import { LeaseLock } from "@june/jobs";
import { reflectionLockName } from "@june/reflection";
import {
  JuneDb,
  SqliteFeedbackRepository,
  SqliteLockStore,
  SqliteMemoryRepository,
  SqliteMessageRepository,
  SqliteSessionRepository,
  SqliteSkillRepository,
  SqliteUserRepository,
} from "@june/store";

import { createLifecycle, createSkillLifecycle } from "./lifecycle.ts";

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
  await new SqliteSessionRepository(db).insert({
    id: "s1",
    userId: "local",
    channel: "api",
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await new SqliteMessageRepository(db).insert({
    id: "u1",
    sessionId: "s1",
    userId: "local",
    role: "user",
    content: "hi",
    kind: "chat",
    redactions: [],
    partial: false,
    traceId: "t",
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  const repo = new SqliteMemoryRepository(db);
  await repo.setActiveVersion(VERSION);
  const put = (m: Memory, v: number[]) =>
    repo.insertWithVectors(m, [{ version: VERSION, embedding: new Float32Array(v) }]);
  await put(memory("old", { createdAt: "2026-04-01T00:00:00.000Z" }), [1, 0]);
  await put(memory("new"), [1, 0]);
  await put(memory("stale", { expiresAt: "2026-05-15T00:00:00.000Z" }), [0, 1]);
  const lock = new LeaseLock(new SqliteLockStore(db), "w1", {
    leaseMs: 30_000,
    clock: fakeClock(NOW),
  });
  return {
    db,
    repo,
    lock,
    lifecycle: createLifecycle({ ids: fakeIds(), db, lock, clock: fakeClock(NOW) }),
  };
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
  const other = new LeaseLock(new SqliteLockStore(db), "w2", {
    leaseMs: 30_000,
    clock: fakeClock(NOW),
  });
  await other.tryAcquire(reflectionLockName("local"));

  expect(await lifecycle.sweepAll({ dryRun: false })).toEqual([]);
});

test("against the real store, the Skill sweep deprecates a weak Skill only when applied, and its dry run matches", async () => {
  const { db, lock } = await setup();
  const repository = new SqliteSkillRepository(db);
  const store: ISkillStore = { rollback: async () => "b".repeat(40) } as unknown as ISkillStore;
  const skills = { repository, store, forget: async () => 0 };
  const stamp = "2026-05-01T00:00:00.000Z";
  await repository.save({
    userId: "local",
    name: "weak",
    status: "active",
    activeVersion: 1,
    createdAt: stamp,
    updatedAt: stamp,
  });
  await repository.addVersion({
    userId: "local",
    skillName: "weak",
    version: 1,
    gitSha: "a".repeat(40),
    toolCeiling: [],
    evalScore: null,
    replay: null,
    createdAt: stamp,
  });
  const feedback = new SqliteFeedbackRepository(db);
  for (const turn of ["a", "b", "c", "d"]) {
    await repository.record({
      userId: "local",
      turnId: turn,
      traceId: "t",
      skillName: "weak",
      version: 1,
      similarity: 0.9,
      injectedAt: stamp,
    });
    await feedback.insert({
      id: `f-${turn}`,
      userId: "local",
      turnId: turn,
      kind: "thumbs_down",
      createdAt: stamp,
    });
  }
  const skillLifecycle = createSkillLifecycle({
    ids: fakeIds(),
    db,
    lock,
    clock: fakeClock(NOW),
    skills,
    config: { minInjections: 4, maxBadRate: 0.5 },
  });

  const dry = await skillLifecycle.sweepAll({ dryRun: true });
  expect((await repository.find("local", "weak"))?.status).toBe("active");
  const applied = await skillLifecycle.sweepAll({ dryRun: false });

  expect(applied).toEqual(dry);
  expect(applied[0]?.deprecated.map((d) => d.skillName)).toEqual(["weak"]);
  expect(await repository.find("local", "weak")).toMatchObject({
    status: "deprecated",
    activeVersion: null,
  });
});
