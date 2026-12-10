import { expect, test } from "bun:test";

import { fakeClock, fakeIds } from "@june/core";
import type {
  EmbeddingVersion,
  IMemoryRepository,
  Memory,
  MemoryOpRecord,
  MemoryWithVector,
} from "@june/core";

import { LifecycleBusy, lifecycleLockName, LifecycleSweeper } from "./lifecycle-sweeper.ts";

const NOW = "2026-06-01T00:00:00.000Z";
const V: EmbeddingVersion = { model: "fake", dim: 2 };

const memory = (id: string, overrides: Partial<Memory> = {}): Memory => ({
  id,
  userId: "u1",
  kind: "semantic",
  content: `secret content ${id}`,
  importance: 0.5,
  confidence: 0.9,
  provenance: { source: "extraction", turnId: "turn", traceId: "t0" },
  supersededBy: null,
  createdAt: "2026-05-01T00:00:00.000Z",
  expiresAt: null,
  lastRecalledAt: null,
  ...overrides,
});

type SweepRepo = Pick<
  IMemoryRepository,
  "listExpired" | "listLiveWithVectors" | "markSuperseded" | "hardDelete" | "getActiveVersion"
>;

class FakeRepo implements SweepRepo {
  memories: Memory[];
  deleted: string[] = [];
  ops: MemoryOpRecord[] = [];
  version: EmbeddingVersion | null = V;
  constructor(
    memories: Memory[],
    private readonly vectors: Record<string, number[]>,
  ) {
    this.memories = memories;
  }
  public async getActiveVersion() {
    return this.version;
  }
  public async listExpired(userId: string, now: string) {
    return this.memories.filter(
      (m) =>
        m.userId === userId &&
        m.supersededBy === null &&
        m.expiresAt !== null &&
        m.expiresAt <= now,
    );
  }
  public async listLiveWithVectors(
    userId: string,
    now: string,
  ): Promise<readonly MemoryWithVector[]> {
    return this.memories
      .filter(
        (m) =>
          m.userId === userId &&
          m.supersededBy === null &&
          (m.expiresAt === null || m.expiresAt > now),
      )
      .flatMap((m) =>
        this.vectors[m.id] ? [{ memory: m, embedding: new Float32Array(this.vectors[m.id]!) }] : [],
      );
  }
  public async markSuperseded(userId: string, id: string, by: string) {
    this.memories = this.memories.map((m) =>
      m.userId === userId && m.id === id ? { ...m, supersededBy: by } : m,
    );
    return true;
  }
  public async hardDelete(userId: string, id: string, op?: MemoryOpRecord) {
    this.memories = this.memories.filter((m) => !(m.userId === userId && m.id === id));
    this.deleted.push(id);
    if (op) this.ops.push(op);
    return true;
  }
}

class FakeLock {
  held = new Set<string>();
  public async tryAcquire(name: string) {
    if (this.held.has(name)) return false;
    this.held.add(name);
    return true;
  }
  public async release(name: string) {
    this.held.delete(name);
  }
}

const SEEDED = (): FakeRepo =>
  new FakeRepo(
    [
      memory("old-tea", { createdAt: "2026-03-01T00:00:00.000Z" }),
      memory("new-tea", { createdAt: "2026-05-01T00:00:00.000Z" }),
      memory("coffee", { createdAt: "2026-04-01T00:00:00.000Z" }),
      memory("stale", { kind: "episodic", expiresAt: "2026-05-15T00:00:00.000Z" }),
      memory("fresh", { kind: "episodic", expiresAt: "2026-07-01T00:00:00.000Z" }),
      memory("theirs", { userId: "u2", expiresAt: "2026-05-15T00:00:00.000Z" }),
    ],
    {
      "old-tea": [1, 0],
      "new-tea": [0.99, 0.05],
      coffee: [0, 1],
      stale: [1, 1],
      fresh: [0.5, 0.9],
    },
  );

function setup(repo: FakeRepo = SEEDED(), lock: FakeLock = new FakeLock()) {
  const sweeper = new LifecycleSweeper({
    ids: fakeIds(),
    repo,
    lock,
    clock: fakeClock(Date.parse(NOW)),
  });
  return { repo, lock, sweeper };
}

test("forgets expired Memories and supersedes the older of a near-duplicate pair with the newer", async () => {
  const { repo, sweeper } = setup();

  const { report, applied } = await sweeper.sweep("u1", { dryRun: false });

  expect(applied).toBe(true);
  expect(report.expired).toEqual([{ memoryId: "stale", expiresAt: "2026-05-15T00:00:00.000Z" }]);
  expect(report.superseded.map((s) => [s.memoryId, s.keptId])).toEqual([["old-tea", "new-tea"]]);
  expect(repo.deleted).toEqual(["stale"]);
  expect(repo.memories.find((m) => m.id === "old-tea")?.supersededBy).toBe("new-tea");
});

test("only expired rows are hard-deleted; live rows, other users' rows and stored Importance are untouched", async () => {
  const { repo, sweeper } = setup();
  const before = repo.memories.map((m) => [m.id, m.importance]);

  await sweeper.sweep("u1", { dryRun: false });

  expect(repo.deleted).toEqual(["stale"]);
  expect(repo.memories.map((m) => [m.id, m.importance]).sort()).toEqual(
    before.filter(([id]) => id !== "stale").sort(),
  );
  expect(repo.memories.find((m) => m.id === "theirs")).toBeDefined();
});

test("the dry-run report equals the applied report and changes nothing", async () => {
  const dry = setup();
  const real = setup();

  const dryResult = await dry.sweeper.sweep("u1", { dryRun: true });
  const realResult = await real.sweeper.sweep("u1", { dryRun: false });

  expect(dryResult.applied).toBe(false);
  expect(dryResult.report).toEqual(realResult.report);
  expect(dry.repo.deleted).toEqual([]);
  expect(dry.repo.memories).toEqual(SEEDED().memories);
});

test("each forget leaves a memory_ops row with source lifecycle and no content", async () => {
  const { repo, sweeper } = setup();

  await sweeper.sweep("u1", { dryRun: false });

  expect(repo.ops).toHaveLength(1);
  expect(repo.ops[0]).toMatchObject({
    userId: "u1",
    memoryId: "stale",
    op: "forget",
    verdict: "forgotten",
    source: "lifecycle",
  });
  expect(JSON.stringify(repo.ops)).not.toContain("secret content");
});

test("three copies of one fact keep only the newest", async () => {
  const repo = new FakeRepo(
    [
      memory("a", { createdAt: "2026-01-01T00:00:00.000Z" }),
      memory("b", { createdAt: "2026-02-01T00:00:00.000Z" }),
      memory("c", { createdAt: "2026-03-01T00:00:00.000Z" }),
    ],
    { a: [1, 0], b: [1, 0], c: [1, 0] },
  );
  const { sweeper } = setup(repo);

  const { report } = await sweeper.sweep("u1", { dryRun: false });

  expect(report.superseded.map((s) => [s.memoryId, s.keptId])).toEqual([
    ["b", "c"],
    ["a", "c"],
  ]);
});

test("a duplicate never crosses kinds, and without an active Embedding version only expiry runs", async () => {
  const repo = new FakeRepo(
    [
      memory("a", { kind: "episodic", createdAt: "2026-01-01T00:00:00.000Z" }),
      memory("b", { createdAt: "2026-02-01T00:00:00.000Z" }),
    ],
    { a: [1, 0], b: [1, 0] },
  );
  const { sweeper } = setup(repo);
  expect((await sweeper.sweep("u1", { dryRun: true })).report.superseded).toEqual([]);

  repo.version = null;
  repo.memories = [memory("x", { expiresAt: "2026-01-01T00:00:00.000Z" }), memory("y")];
  const { report } = await sweeper.sweep("u1", { dryRun: true });
  expect(report.expired.map((e) => e.memoryId)).toEqual(["x"]);
  expect(report.superseded).toEqual([]);
});

test("two sweeps for one user never overlap: the second is refused and the lock is released after", async () => {
  const lock = new FakeLock();
  const { sweeper } = setup(SEEDED(), lock);
  lock.held.add(lifecycleLockName("u1"));

  await expect(sweeper.sweep("u1", { dryRun: false })).rejects.toBeInstanceOf(LifecycleBusy);

  lock.held.clear();
  await sweeper.sweep("u1", { dryRun: false });
  expect(lock.held.size).toBe(0);
});

test("a sweep has its own lock name, other users' sweeps do not block it, and it also holds the extra locks it is given", async () => {
  const lock = new FakeLock();
  const sweeper = new LifecycleSweeper({
    ids: fakeIds(),
    repo: SEEDED(),
    lock,
    clock: fakeClock(Date.parse(NOW)),
    alsoHold: (userId) => [`reflection:${userId}`],
  });
  expect(lifecycleLockName("u1")).not.toBe("reflection:u1");
  lock.held.add(lifecycleLockName("u2"));

  await expect(sweeper.sweep("u1", { dryRun: true })).resolves.toBeDefined();

  lock.held.add("reflection:u1");
  await expect(sweeper.sweep("u1", { dryRun: true })).rejects.toBeInstanceOf(LifecycleBusy);
  expect([...lock.held].sort()).toEqual([lifecycleLockName("u2"), "reflection:u1"].sort());
});

test("a dry run still takes the lock so it reports a consistent view", async () => {
  const lock = new FakeLock();
  const { sweeper } = setup(SEEDED(), lock);
  lock.held.add(lifecycleLockName("u1"));

  await expect(sweeper.sweep("u1", { dryRun: true })).rejects.toBeInstanceOf(LifecycleBusy);
});
