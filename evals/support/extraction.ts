import { createWorker } from "@app/worker/create-worker.ts";
import { loadMemoryWriteConfig, loadRecallConfig } from "@june/config";
import { fakePrompts } from "@june/core";
import type { EmbeddingVersion, IClock, IModelGateway } from "@june/core";
import { FakeEmbedder, type FakeStep } from "@june/gateway";
import { FanOutSpanExporter, InMemorySpanExporter } from "@june/obs";
import { SystemClock, UlidGenerator } from "@june/platform";
import { type JuneDb, SqliteTraceStore } from "@june/store";

import { EVAL_EMBEDDING_VERSION, type EvalApp } from "./eval-app.ts";

export const EXTRACT_USAGE = {
  type: "usage",
  model: "small-fake",
  usage: { inputTokens: 1, outputTokens: 1 },
} as const;

/** A scripted extractor reply: the small Tier answers with this JSON text. */
export const extractorReply = (...operations: readonly unknown[]): readonly FakeStep[] => [
  { type: "delta", text: JSON.stringify({ operations }) },
  EXTRACT_USAGE,
];

/** As in production: the worker's ended spans also reach the database. */
export const storingSpans = (db: JuneDb, exporter: InMemorySpanExporter): FanOutSpanExporter =>
  new FanOutSpanExporter([exporter, new SqliteTraceStore(db)], (error) => {
    throw error;
  });

export interface ExtractionWorkerOptions {
  readonly db: JuneDb;
  /** Plays the small Tier: one script per `memory.extract` run. */
  readonly gateway: IModelGateway;
  readonly clock?: IClock;
  /** The wanted Embedding version; default `EVAL_EMBEDDING_VERSION`. Another one drives a re-index. */
  readonly wantedVersion?: EmbeddingVersion;
}

/**
 * The production worker wiring (`createWorker`) over the eval database, with a scripted small
 * model and `FakeEmbedder`. `runner.drain()` runs the `memory.extract` jobs the API queued.
 */
export function createExtractionWorker({
  db,
  gateway,
  clock = new SystemClock(),
  wantedVersion,
}: ExtractionWorkerOptions) {
  const exporter = new InMemorySpanExporter();
  const worker = createWorker({
    db,
    exporter: storingSpans(db, exporter),
    jobLeaseMs: 30_000,
    lockLeaseMs: 30_000,
    clock,
    ids: new UlidGenerator(clock),
    onError: () => {},
    extraction: {
      gateway,
      prompts: fakePrompts(),
      embedder: new FakeEmbedder(),
      wantedVersion: wantedVersion ?? EVAL_EMBEDDING_VERSION,
      writeConfig: loadMemoryWriteConfig({}),
      recall: loadRecallConfig({}),
    },
  });
  return { ...worker, exporter };
}

/** One Turn through the API app; returns its ids. */
export async function chatTurn(
  app: EvalApp,
  content: string,
): Promise<{ sessionId: string; turnId: string; traceId: string }> {
  const created = await app.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  const res = await app.app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content }),
  });
  const meta = /event: meta\ndata: (.*)/.exec(await res.text());
  const { turnId, traceId } = JSON.parse(meta![1]!) as { turnId: string; traceId: string };
  return { sessionId, turnId, traceId };
}
