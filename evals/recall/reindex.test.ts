import { afterEach, beforeEach, expect, test } from "bun:test";

import { createMemoryWrite } from "@app/api/shared/memory.ts";
import { loadMemoryWriteConfig, loadRecallConfig } from "@june/config";
import { fakeClock, fakeIds } from "@june/core";
import type { EmbeddingVersion, Envelope, Memory } from "@june/core";
import { InProcessEventBus } from "@june/events";
import { FakeEmbedder, FakeModelGateway } from "@june/gateway";
import { ActiveVersionCache, MemoryIndex, MemoryRecall } from "@june/memory";
import { InMemorySpanExporter, Tracer } from "@june/obs";
import { JuneDb, SqliteAuditLog, SqliteMemoryRepository } from "@june/store";

import { EVAL_EMBEDDING_VERSION } from "../support/eval-app.ts";
import { createExtractionWorker } from "../support/extraction.ts";
import { rowsWithoutUserId } from "../support/memory-scan.ts";

const OLD = EVAL_EMBEDDING_VERSION;
const NEW: EmbeddingVersion = { model: "fake-embed-v2", dim: 48 };
const USER = "rememberer";
const ENVELOPE: Envelope = { userId: USER, sessionId: "s", traceId: "t", principal: "user" };
/**
 * Each query and the Memories that truly match it. Ranks past those are the fake embedder's hash
 * collisions, which differ per dimension, so only the true matches are compared across versions.
 */
const EXPECTED: Readonly<Record<string, readonly string[]>> = {
  coffee: ["m0", "m6"],
  berlin: ["m1"],
  dog: ["m2"],
  "piano lessons": ["m3"],
};
const QUERIES = Object.keys(EXPECTED);
const WRITTEN_DURING = "chess1";
const FACTS = [
  "likes black coffee in the morning",
  "lives in Berlin near the park",
  "has a dog named Rex",
  "takes piano lessons on Tuesday",
  "works as a nurse",
  "allergic to peanuts",
  "drinks coffee with oat milk",
] as const;

let db: JuneDb;
let repo: SqliteMemoryRepository;
beforeEach(() => {
  db = JuneDb.open(":memory:");
  repo = new SqliteMemoryRepository(db);
});
afterEach(() => db.close());

const memory = (id: string, content: string): Memory => ({
  id,
  userId: USER,
  kind: "semantic",
  content,
  importance: 0.5,
  confidence: 0.9,
  provenance: { source: "extraction", turnId: "turn", traceId: "trace" },
  supersededBy: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  expiresAt: null,
  lastRecalledAt: null,
});

async function seed(): Promise<void> {
  const embedder = new FakeEmbedder();
  for (const [i, text] of FACTS.entries()) {
    const [embedding] = await embedder.embed([text], OLD);
    await repo.insertWithVectors(memory(`m${i}`, text), [{ version: OLD, embedding: embedding! }]);
  }
  await repo.setActiveVersion(OLD);
}

/** Recall reads the active version from kv on every call, like the API does after a cache expiry. */
function recaller() {
  const recall = new MemoryRecall({
    repo,
    index: new MemoryIndex({
      repo,
      embedder: new FakeEmbedder(),
      versions: { get: () => repo.getActiveVersion() },
      wantedVersion: null,
    }),
    ranking: loadRecallConfig({}).ranking,
    tracer: new Tracer(new InMemorySpanExporter(), fakeClock()),
    clock: fakeClock("2026-01-02T00:00:00.000Z"),
  });
  const ids = async (text: string): Promise<string[]> =>
    (await recall.recall({ text, limit: 5 }, ENVELOPE)).map((h) => h.memory.id);
  return {
    /** Every query's full ranked ids. */
    async all(): Promise<Record<string, string[]>> {
      const out: Record<string, string[]> = {};
      for (const text of QUERIES) out[text] = await ids(text);
      return out;
    },
    async topOne(text: string): Promise<string[]> {
      return (await ids(text)).slice(0, 1);
    },
  };
}

/** The ids that truly match `query`, in rank order. */
const trueMatches = (ranked: readonly string[] | undefined, query: string): string[] =>
  (ranked ?? []).slice(0, EXPECTED[query]?.length ?? 0);

function newVersionWriter() {
  return createMemoryWrite({
    clock: fakeClock(),
    repo,
    embedder: new FakeEmbedder(),
    wantedVersion: NEW,
    audit: new SqliteAuditLog(db),
    events: new InProcessEventBus(),
    config: loadMemoryWriteConfig({}),
    ids: fakeIds(() => WRITTEN_DURING),
  }).writer;
}

test("Recall returns the same top results before, during and after a re-index", async () => {
  await seed();
  const recalled = recaller();
  const before = await recalled.all();
  for (const query of QUERIES) {
    expect([query, new Set(trueMatches(before[query], query))]).toEqual([
      query,
      new Set(EXPECTED[query]),
    ]);
  }
  const worker = createExtractionWorker({
    db,
    gateway: FakeModelGateway.steps([]),
    wantedVersion: NEW,
  });

  expect(await worker.reindex!.schedule(ENVELOPE)).toBe("enqueued");

  // During: one batch embedded, the active version is still the old one, so every rank is identical.
  await worker.reindex!.reindexer.embedBatch(NEW, 3);
  expect(await repo.getActiveVersion()).toEqual(OLD);
  expect(await recalled.all()).toEqual(before);

  // A write mid re-index carries vectors for both versions, and Recall finds it at once.
  const [written] = await newVersionWriter().apply(
    [
      {
        op: "add",
        memory: {
          kind: "semantic",
          content: "plays chess on Sundays",
          importance: 0.5,
          confidence: 0.9,
          provenance: { source: "user", turnId: null, traceId: "t" },
        },
      },
    ],
    ENVELOPE,
  );
  expect(written?.status).toBe("written");
  expect(db.rows("memory_vec_32")).toHaveLength(FACTS.length + 1);
  expect(db.rows("memory_vec_48")).toHaveLength(4);
  expect(await recalled.topOne("chess")).toEqual([WRITTEN_DURING]);

  // After: the job finishes, the version switched, old vectors gone, the true matches unchanged and in order.
  await worker.runner.drain();
  expect(await repo.getActiveVersion()).toEqual(NEW);
  expect(db.rows("memory_vec_32")).toHaveLength(0);
  expect(db.rows("memory_vec_48")).toHaveLength(FACTS.length + 1);
  const after = await recalled.all();
  for (const query of QUERIES) {
    expect([query, trueMatches(after[query], query)]).toEqual([
      query,
      trueMatches(before[query], query),
    ]);
  }
  expect(await recalled.topOne("chess")).toEqual([WRITTEN_DURING]);
  expect(db.rows("audit_log").some((r) => r.action === "memory.reindexed")).toBe(true);
  expect(rowsWithoutUserId(db)).toEqual([]);
});

test("a re-index that is only partly done leaves Recall on the old version, unchanged", async () => {
  await seed();
  const recalled = recaller();
  const before = await recalled.all();
  const worker = createExtractionWorker({
    db,
    gateway: FakeModelGateway.steps([]),
    wantedVersion: NEW,
  });
  await worker.reindex!.schedule(ENVELOPE);

  await worker.reindex!.reindexer.embedBatch(NEW, FACTS.length - 1);

  expect(db.rows("memory_vec_48")).toHaveLength(FACTS.length - 1);
  expect(await repo.getActiveVersion()).toEqual(OLD);
  expect(await recalled.all()).toEqual(before);
});

test("a cached old active version still finds vector-only matches right after the switch", async () => {
  await seed();
  const cache = new ActiveVersionCache(repo, { ttlMs: 5_000, clock: fakeClock(0) });
  const recall = new MemoryRecall({
    repo,
    index: new MemoryIndex({
      repo,
      embedder: new FakeEmbedder(),
      versions: cache,
      wantedVersion: null,
    }),
    ranking: loadRecallConfig({}).ranking,
    tracer: new Tracer(new InMemorySpanExporter(), fakeClock()),
    clock: fakeClock("2026-01-02T00:00:00.000Z"),
  });
  const noKeywordOverlap = { text: "zzqx", limit: 5 };
  expect(await cache.get()).toEqual(OLD);
  expect((await recall.recall(noKeywordOverlap, ENVELOPE)).length).toBeGreaterThan(0);
  const worker = createExtractionWorker({
    db,
    gateway: FakeModelGateway.steps([]),
    wantedVersion: NEW,
  });
  await worker.reindex!.schedule(ENVELOPE);

  await worker.runner.drain();

  expect(await repo.getActiveVersion()).toEqual(NEW);
  expect((await recall.recall(noKeywordOverlap, ENVELOPE)).length).toBeGreaterThan(0);
});

test("switching deletes the vectors of every version except the active one", async () => {
  await seed();
  const THIRD: EmbeddingVersion = { model: "fake-embed-v3", dim: 40 };
  const [embedding] = await new FakeEmbedder().embed([FACTS[0]], THIRD);
  await repo.putVector(USER, "m0", { version: THIRD, embedding: embedding! });
  const worker = createExtractionWorker({
    db,
    gateway: FakeModelGateway.steps([]),
    wantedVersion: NEW,
  });
  await worker.reindex!.schedule(ENVELOPE);

  await worker.runner.drain();

  expect(db.rows("memory_vec_32")).toHaveLength(0);
  expect(db.rows("memory_vec_40")).toHaveLength(0);
  expect(db.rows("memory_vec_48")).toHaveLength(FACTS.length);
});
