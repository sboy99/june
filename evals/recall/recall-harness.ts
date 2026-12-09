import { loadRecallConfig } from "@june/config";
import { DAY_MS, type Envelope, type IEmbedder, type EmbeddingVersion } from "@june/core";
import { ActiveVersionCache, MemoryRecall } from "@june/memory";
import { InMemorySpanExporter, Tracer } from "@june/obs";
import { SystemClock } from "@june/platform";
import { JuneDb, SqliteMemoryRepository, SqliteUserRepository } from "@june/store";
import { RECALL_K, type RecallFn, type RecallSuite } from "./recall-suite.ts";

const USER_ID = "recall-eval";

export interface SeededRecall {
  readonly recall: RecallFn;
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
export async function createSeededRecall({ suite, embedder, version }: SeededRecallOptions): Promise<SeededRecall> {
  const db = JuneDb.open(":memory:");
  const clock = new SystemClock();
  const now = clock.now().getTime();
  await new SqliteUserRepository(db).upsert(USER_ID, new Date(now).toISOString());
  const repo = new SqliteMemoryRepository(db);
  const vectors = await embedder.embed(suite.memories.map((m) => m.content), version);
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
        createdAt: new Date(now - DAY_MS).toISOString(),
        expiresAt: null,
        lastRecalledAt: null,
      },
      [{ version, embedding: vectors[index]! }],
    );
  }
  await repo.setActiveVersion(version);
  const reader = new MemoryRecall({
    repo,
    embedder,
    versions: new ActiveVersionCache(repo, { clock, ttlMs: 0 }),
    ranking: loadRecallConfig({}).ranking,
    tracer: new Tracer(new InMemorySpanExporter(), clock),
    clock,
  });
  const envelope: Envelope = { userId: USER_ID, sessionId: "recall-eval", traceId: "recall-eval", principal: "user" };
  return {
    recall: async (text) => (await reader.recall({ text, limit: RECALL_K }, envelope)).map((hit) => hit.memory.id),
    close: () => db.close(),
  };
}
