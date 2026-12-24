import { afterEach, beforeEach, expect, test } from "bun:test";

import { createMemoryWrite } from "@app/api/shared/memory.ts";
import { fakeClock } from "@june/core";
import type { EmbeddingVersion, Envelope, IEmbedder } from "@june/core";
import { FakeEmbedder } from "@june/gateway";
import { LeaseLock } from "@june/jobs";
import { MemoryRecall } from "@june/memory";
import { JuneDb, SqliteAuditLog, SqliteLockStore, SqliteMemoryRepository } from "@june/store";

import { createReindex } from "./reindex.ts";

const VERSION: EmbeddingVersion = { model: "fake", dim: 8 };
const clock = fakeClock();
const inSession = (sessionId: string): Envelope => ({
  userId: "u",
  sessionId,
  traceId: `trace-${sessionId}`,
  principal: "user",
});
const rejecting: IEmbedder = { embed: async () => Promise.reject(new Error("DEGRADED")) };

let db: JuneDb;
let repo: SqliteMemoryRepository;
beforeEach(async () => {
  db = JuneDb.open(":memory:");
  repo = new SqliteMemoryRepository(db);
  await repo.setActiveVersion(VERSION);
});
afterEach(() => db.close());

let lastId = 0;
function writer(embedder: IEmbedder) {
  return createMemoryWrite({
    repo,
    embedder,
    wantedVersion: VERSION,
    audit: new SqliteAuditLog(db),
    events: { publish: async () => undefined, subscribe: () => () => undefined },
    config: { episodicTtlDays: 180, maxChars: 500 },
    clock,
    ids: { next: () => `id-${++lastId}`, nextTraceId: () => `t-${++lastId}` },
  }).writer;
}

function recall(embedder: IEmbedder) {
  return new MemoryRecall({
    repo,
    embedder,
    versions: { get: () => repo.getActiveVersion() },
    ranking: { weights: { relevance: 1, recency: 0, importance: 0 }, halfLifeDays: 30 },
    tracer: { startSpan: () => ({ setAttribute() {}, setError() {}, end() {} }) },
    clock,
  });
}

const teach = (embedder: IEmbedder) =>
  writer(embedder).apply(
    [
      {
        op: "add",
        key: "k1",
        memory: {
          kind: "semantic",
          content: "The user's name is Sboy.",
          importance: 0.8,
          confidence: 1,
          provenance: { source: "extraction", turnId: "turn", traceId: "trace-a" },
        },
      },
    ],
    inSession("a"),
  );

const askWhoAmI = async (embedder: IEmbedder): Promise<readonly string[]> => {
  const hits = await recall(embedder).recall({ text: "who am i?", limit: 10 }, inSession("b"));
  return hits.filter((h) => h.relevance >= 0.45).map((h) => h.memory.content);
};

test("a Memory taught while the embedder is down is recalled in another Session", async () => {
  await teach(rejecting);

  expect(await askWhoAmI(rejecting)).toEqual(["The user's name is Sboy."]);
});

test("a Memory taught before an outage is still recalled during it", async () => {
  await teach(new FakeEmbedder());

  expect(await askWhoAmI(rejecting)).toEqual(["The user's name is Sboy."]);
});

test("the worker backfills the vectors once the embedder is back", async () => {
  await teach(rejecting);
  const { backfill } = createReindex(
    { embedder: new FakeEmbedder(), wantedVersion: VERSION },
    {
      db,
      audit: new SqliteAuditLog(db),
      queue: undefined as never,
      lock: new LeaseLock(new SqliteLockStore(db), "a", { clock, leaseMs: 60_000 }),
      clock,
    },
  );

  expect(await backfill()).toBe(1);
  expect(await repo.listMissingVectors(VERSION, 10)).toEqual([]);
});
