import { afterEach, beforeEach, expect, test } from "bun:test";

import { createMemoryWrite } from "@app/api/shared/memory.ts";
import { loadMemoryWriteConfig, loadRecallConfig } from "@june/config";
import { ContextBuilder, RECALL_LIMIT, SoulProvider } from "@june/context";
import { fakeClock, fakeIds } from "@june/core";
import type { EmbeddingVersion, Envelope, IEmbedder, MemoryOp } from "@june/core";
import { InProcessEventBus } from "@june/events";
import { FakeEmbedder } from "@june/gateway";
import { LeaseLock } from "@june/jobs";
import {
  ActiveVersionCache,
  MemoryIndex,
  MemoryRecall,
  Reindexer,
  uncachedVersions,
} from "@june/memory";
import type { ActiveVersionSource } from "@june/memory";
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

const uncached = (): ActiveVersionSource => uncachedVersions(repo);

const indexWith = (embedder: IEmbedder, versions: ActiveVersionSource = uncached()) =>
  new MemoryIndex({
    repo,
    embedder,
    versions,
    wantedVersion: NEW,
  });

const reindexer = (embedder: IEmbedder = new FakeEmbedder()) =>
  new Reindexer({
    repo,
    index: indexWith(embedder),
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

const down: IEmbedder = { embed: async () => Promise.reject(new Error("DEGRADED")) };

/** The content of the Memories the Context Builder sends for a Turn, its floor and budget as configured. */
async function sent(embedder: IEmbedder, index = indexWith(embedder)): Promise<string[]> {
  const { ranking, memoryTokens, minRelevance } = loadRecallConfig({});
  const reader = new MemoryRecall({
    repo,
    index,
    ranking,
    tracer: { startSpan: () => ({ setAttribute() {}, setError() {}, end() {} }) },
    clock,
  });
  const context = new ContextBuilder({
    soul: await SoulProvider.load("soul.md", async () => "soul"),
    window: { windowTokens: 8000, reserveTokens: 0 },
    memory: { reader, tokens: memoryTokens, minRelevance },
  });
  const { messages } = await context.build([], "who am i?", { envelope: ENVELOPE });
  const block = messages.find((m) => m.content.startsWith("<memories"))?.content ?? "";
  return block
    .split("\n")
    .slice(1, -1)
    .map((line) => line.replace(/^- \[[^\]]*\] /, ""));
}

const teach = (embedder: IEmbedder, content = "The user's name is Sboy.") =>
  writer(embedder, OLD).apply(
    [{ ...TAUGHT, memory: { ...TAUGHT.memory, content } } as MemoryOp],
    ENVELOPE,
  );

test("a Memory taught while the embedder is down is recalled during the outage", async () => {
  await teach(down);

  expect(await sent(down)).toEqual(["The user's name is Sboy."]);
});

test("stand-ins are marked as such and all sent up to the Recall limit, not only the first few", async () => {
  const facts = Array.from({ length: 12 }, (_, i) => `fact number ${i}`);
  for (const fact of facts) await teach(new FakeEmbedder(), fact);

  const found = await indexWith(down).search("u", "who am i?", clock.now().toISOString(), 20);

  expect(found.standIn).toBe(true);
  expect(found.memories).toHaveLength(12);
  expect(await sent(down)).toHaveLength(RECALL_LIMIT);
});

test("backfill gives the outage's Memories their vector once the embedder is back", async () => {
  await teach(down);
  await expect(indexWith(down).backfill()).rejects.toThrow("DEGRADED");

  expect(await indexWith(new FakeEmbedder()).backfill()).toBe(1);

  expect(await repo.listMissingVectors(OLD, 10)).toEqual([]);
  const found = await indexWith(new FakeEmbedder()).search(
    "u",
    "name",
    clock.now().toISOString(),
    20,
  );
  expect(found.standIn).toBe(false);
  expect(found.memories).toHaveLength(1);
});

test("a query whose cached version was switched away re-reads it and still finds the Memory", async () => {
  await teach(new FakeEmbedder());
  await reindexer().run(NEW, ENVELOPE);
  const stale = new MemoryIndex({
    repo,
    embedder: new FakeEmbedder(),
    versions: { get: async () => OLD, refresh: () => repo.getActiveVersion() },
    wantedVersion: null,
  });

  const found = await stale.search("u", "name", clock.now().toISOString(), 20);

  expect(found.standIn).toBe(false);
  expect(found.memories).toHaveLength(1);
});

/** A query whose embedding is in flight while a re-index switches from OLD to NEW. */
async function searchAcrossSwitch(versions: ActiveVersionSource) {
  await teach(new FakeEmbedder());
  const held = heldEmbedder();
  const index = indexWith(held.embedder, versions);
  const searched = index.search("u", "who am i?", clock.now().toISOString(), 20);
  await held.requested;
  await reindexer().run(NEW, ENVELOPE);
  held.release();
  return { found: await searched, index, embedder: held.embedder };
}

test.each([
  ["a cached", () => new ActiveVersionCache(repo, { clock })],
  ["an uncached", uncached],
])(
  "a query in flight across a version switch still finds the Memory with %s version source",
  async (_, versions) => {
    const { found, index, embedder } = await searchAcrossSwitch(versions());

    expect(found.standIn).toBe(false);
    expect(found.memories).toHaveLength(1);
    expect(found.version).toEqual(NEW);
    expect(await sent(embedder, index)).toEqual(["The user's name is Sboy."]);
  },
);

test("a backfill batch in flight across a switch leaves no vector under the old version", async () => {
  await teach(down);
  const held = heldEmbedder();
  const backfilled = indexWith(held.embedder).backfill();
  await held.requested;

  await reindexer().run(NEW, ENVELOPE);
  held.release();

  expect(await backfilled).toBe(0);
  expect(db.rows("memory_vec_8")).toHaveLength(0);
  expect(db.rows("memory_vec_16")).toHaveLength(1);
});

test("a reader with no wanted version writes under the active version alone", async () => {
  const index = new MemoryIndex({
    repo,
    embedder: new FakeEmbedder(),
    versions: uncached(),
    wantedVersion: null,
  });

  const [embedded] = await index.embed(["green tea"]);

  expect(embedded!.vectors.map((v) => v.version)).toEqual([OLD]);
});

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
