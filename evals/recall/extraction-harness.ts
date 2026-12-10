import { DAY_MS, type IEmbedder, type IModelGateway, isoAt } from "@june/core";
import { FakeModelGateway } from "@june/gateway";
import { SystemClock } from "@june/platform";
import { JuneDb, SqliteMemoryRepository } from "@june/store";

import { createEvalApp, EVAL_EMBEDDING_VERSION } from "../support/eval-app.ts";
import { chatTurn, createExtractionWorker } from "../support/extraction.ts";
import type { ExtractionCase, ExtractionOutcome } from "./extraction-suite.ts";

const USER_ID = "extraction-eval";
const USAGE = {
  type: "usage",
  model: "scripted",
  usage: { inputTokens: 1, outputTokens: 1 },
} as const;

export interface ExtractionRunOptions {
  /** Plays the `small` Tier: a scripted gateway offline, the real one in the live Eval. */
  readonly gateway: IModelGateway;
}

interface MemoryRowRecord {
  readonly id: string;
  readonly content: string;
  readonly superseded_by: string | null;
}

/**
 * One case through the production path: the seeded memories, a Turn through the API app whose
 * reply is the case's scripted one, then the worker's `memory.extract` job against `options.gateway`.
 * Returns the user's memory rows afterwards.
 */
export async function runExtractionCase(
  testCase: ExtractionCase,
  { gateway }: ExtractionRunOptions,
): Promise<ExtractionOutcome> {
  const db = JuneDb.open(":memory:");
  try {
    const chat = FakeModelGateway.steps([[{ type: "delta", text: testCase.reply }, USAGE]]);
    const app = await createEvalApp({ db, userId: USER_ID, gateway: chat });
    await seed(db, app.embedder, testCase);
    await chatTurn(app, testCase.user);
    await createExtractionWorker({ db, gateway }).runner.drain();
    const rows = db.rows("memories") as unknown as readonly MemoryRowRecord[];
    return {
      memories: rows.map((r) => ({ id: r.id, content: r.content, supersededBy: r.superseded_by })),
    };
  } finally {
    db.close();
  }
}

async function seed(db: JuneDb, embedder: IEmbedder, testCase: ExtractionCase): Promise<void> {
  const repo = new SqliteMemoryRepository(db);
  const createdAt = isoAt(new SystemClock().now().getTime() - DAY_MS);
  for (const m of testCase.seeded) {
    const [embedding] = await embedder.embed([m.content], EVAL_EMBEDDING_VERSION);
    await repo.insertWithVectors(
      {
        id: m.id,
        userId: USER_ID,
        kind: "semantic",
        content: m.content,
        importance: 0.5,
        confidence: 0.9,
        provenance: { source: "user", turnId: null, traceId: "extraction-eval" },
        supersededBy: null,
        createdAt,
        expiresAt: null,
        lastRecalledAt: null,
      },
      [{ version: EVAL_EMBEDDING_VERSION, embedding: embedding! }],
    );
  }
  await repo.setActiveVersion(EVAL_EMBEDDING_VERSION);
}
