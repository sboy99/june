import { loadRecallConfig } from "@june/config";
import { RECALL_LIMIT } from "@june/context";
import { DAY_MS, type EmbeddingVersion, type Envelope, type IEmbedder, isoAt } from "@june/core";
import { ActiveVersionCache, MemoryIndex, MemoryRecall } from "@june/memory";
import { InMemorySpanExporter, Tracer } from "@june/obs";
import { SystemClock } from "@june/platform";
import { JuneDb, SqliteMemoryRepository, SqliteUserRepository } from "@june/store";

import { RECALL_K, type RecallFn, type RecallHitsFn, type RecallSuite } from "./recall-suite.ts";

const USER_ID = "recall-eval";

export interface SeededRecall {
  readonly recall: RecallFn;
  /** The hits the Context Builder would get (top `RECALL_LIMIT`), each with its fused relevance. */
  readonly hits: RecallHitsFn;
  close(): void;
}

export interface SeededRecallOptions {
  readonly suite: RecallSuite;
  /** The embedder under test: `FakeEmbedder` offline, the real one in the live Eval. */
  readonly embedder: IEmbedder;
  readonly version: EmbeddingVersion;
}

/**
 * Seeds the suite's Memories into an in-memory database, embedded with `embedder`, and returns the
 * production `MemoryRecall` over it as a function from query text to the top memory ids.
 */
export async function createSeededRecall({
  suite,
  embedder,
  version,
}: SeededRecallOptions): Promise<SeededRecall> {
  const db = JuneDb.open(":memory:");
  const clock = new SystemClock();
  const now = clock.now().getTime();
  await new SqliteUserRepository(db).upsert(USER_ID, isoAt(now));
  const repo = new SqliteMemoryRepository(db);
  const vectors = await embedder.embed(
    suite.memories.map((m) => m.content),
    version,
  );
  for (const [index, m] of suite.memories.entries()) {
    await repo.insertWithVectors(
      {
        id: m.id,
        userId: USER_ID,
        kind: m.kind,
        content: m.content,
        importance: 0.5,
        confidence: 0.9,
        provenance: { source: "user", turnId: null, traceId: "recall-eval" },
        supersededBy: null,
        createdAt: isoAt(now - DAY_MS),
        expiresAt: null,
        lastRecalledAt: null,
      },
      [{ version, embedding: vectors[index]! }],
    );
  }
  await repo.setActiveVersion(version);
  const reader = new MemoryRecall({
    repo,
    index: new MemoryIndex({
      repo,
      embedder,
      versions: new ActiveVersionCache(repo, { clock, ttlMs: 0 }),
      wantedVersion: null,
    }),
    ranking: loadRecallConfig({}).ranking,
    tracer: new Tracer(new InMemorySpanExporter(), clock),
    clock,
  });
  const envelope: Envelope = {
    userId: USER_ID,
    sessionId: "recall-eval",
    traceId: "recall-eval",
    principal: "user",
  };
  return {
    recall: async (text) =>
      (await reader.recall({ text, limit: RECALL_K }, envelope)).map((hit) => hit.memory.id),
    hits: async (text) =>
      (await reader.recall({ text, limit: RECALL_LIMIT }, envelope)).map((hit) => ({
        id: hit.memory.id,
        relevance: hit.relevance,
      })),
    close: () => db.close(),
  };
}
