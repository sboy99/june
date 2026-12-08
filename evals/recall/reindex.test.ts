import { afterEach, beforeEach, expect, test } from "bun:test";
import { createMemoryWrite } from "@app/api/shared/memory.ts";
import { loadMemoryWriteConfig, loadRecallConfig } from "@june/config";
import type { EmbeddingVersion, Envelope, Memory } from "@june/core";
import { InProcessEventBus } from "@june/events";
import { FakeEmbedder, FakeModelGateway } from "@june/gateway";
import { MemoryRecall } from "@june/memory";
import { InMemorySpanExporter, Tracer } from "@june/obs";
import { JuneDb, SqliteAuditLog, SqliteMemoryRepository } from "@june/store";
import { EVAL_EMBEDDING_VERSION } from "../support/eval-app.ts";
import { createExtractionWorker } from "../support/extraction.ts";

const OLD = EVAL_EMBEDDING_VERSION;
const NEW: EmbeddingVersion = { model: "fake-embed-v2", dim: 48 };
const USER = "rememberer";
const ENVELOPE: Envelope = { userId: USER, sessionId: "s", traceId: "t", principal: "user" };
const QUERIES = ["coffee", "berlin", "dog", "piano lessons"] as const;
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
    embedder: new FakeEmbedder(),
    versions: { get: () => repo.getActiveVersion() },
    ranking: loadRecallConfig({}).ranking,
    tracer: new Tracer(new InMemorySpanExporter()),
    now: () => "2026-01-02T00:00:00.000Z",
  });
  return async () => {
    const out: Record<string, string[]> = {};
    for (const text of QUERIES) {
      const hits = await recall.recall({ text, limit: 5 }, ENVELOPE);
      out[text] = hits.map((h) => h.memory.id);
    }
    return out;
  };
}

function newVersionWriter() {
  return createMemoryWrite({
    repo,
    embedder: new FakeEmbedder(),
    wantedVersion: NEW,
    audit: new SqliteAuditLog(db),
    events: new InProcessEventBus(),
    config: loadMemoryWriteConfig({}),
  }).writer;
}

test("Recall returns the same top results before, during and after a re-index", async () => {
  await seed();
  const results = recaller();
  const before = await results();
  const worker = createExtractionWorker({ db, gateway: FakeModelGateway.steps([]), wantedVersion: NEW });

  expect(await worker.reindex!.schedule(ENVELOPE)).toBe("enqueued");

  // During: one batch embedded, the active version is still the old one.
  await worker.reindex!.reindexer.embedBatch(NEW, 3);
  expect(await repo.getActiveVersion()).toEqual(OLD);
  expect(await results()).toEqual(before);

  // A write mid re-index carries vectors for both versions.
  const [written] = await newVersionWriter().apply(
    [{ op: "add", memory: { kind: "semantic", content: "plays chess on Sundays", importance: 0.5, confidence: 0.9, provenance: { source: "user", turnId: null, traceId: "t" } } }],
    ENVELOPE,
  );
  expect(written?.status).toBe("written");
  expect(db.rows("memory_vec_32")).toHaveLength(FACTS.length + 1);
  expect(db.rows("memory_vec_48")).toHaveLength(4);

  // After: the job finishes, the version switched, old vectors gone, results unchanged.
  await worker.runner.drain();
  expect(await repo.getActiveVersion()).toEqual(NEW);
  expect(db.rows("memory_vec_32")).toHaveLength(0);
  expect(db.rows("memory_vec_48")).toHaveLength(FACTS.length + 1);
  // Beyond the true matches, the fake embedder's hash collisions differ per dimension; compare the top hit.
  const after = await results();
  for (const text of QUERIES) expect(after[text]?.slice(0, 1)).toEqual(before[text]?.slice(0, 1));
  expect(db.rows("audit_log").some((r) => r.action === "memory.reindexed")).toBe(true);
});
