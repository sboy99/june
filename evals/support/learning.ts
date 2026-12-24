import { createWorker } from "@app/worker/create-worker.ts";
import { DEFAULT_AFFECT_CONFIG, loadMemoryWriteConfig } from "@june/config";
import {
  type FakeClock,
  fakeClock,
  fakePrompts,
  type IModelGateway,
  type IPromptRegistry,
  isoAt,
  type Memory,
} from "@june/core";
import { FakeEmbedder, type FakeStep } from "@june/gateway";
import { InMemorySpanExporter } from "@june/obs";
import { SystemClock, UlidGenerator } from "@june/platform";
import type { JuneDb } from "@june/store";

import { EVAL_EMBEDDING_VERSION, type EvalApp } from "./eval-app.ts";

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
/** A Window of two Turns, so a test needs only two Turns to make a Reflection due. */
export const WINDOW_TURNS = 2;
const FEEDBACK_CONFIG = {
  abandonMs: 30 * MINUTE_MS,
  minConfidence: 0.7,
  abandonLookbackMs: 24 * HOUR_MS,
};
const SMALL_USAGE = {
  type: "usage",
  model: "small-fake",
  usage: { inputTokens: 1, outputTokens: 1 },
} as const;

/** A scripted small-Tier reply carrying JSON. */
export const jsonReply = (output: unknown): readonly FakeStep[] => [
  { type: "delta", text: JSON.stringify(output) },
  SMALL_USAGE,
];

/** One Reflection proposal; `turns` are Window refs (`t1`, `t2`, ...). */
export const proposal = (
  content: string,
  turns: readonly string[] = ["t1"],
  extra: Record<string, unknown> = {},
) => ({
  content,
  importance: 0.7,
  confidence: 0.8,
  supportingTurns: turns,
  ...extra,
});

export interface LearningWorkerOptions {
  readonly db: JuneDb;
  /** Plays the small Tier for Reflection: one script per `reflection.run`. */
  readonly reflection: IModelGateway;
  /** Reflection's prompts; default placeholders, so a real model needs a `PromptRegistry`. */
  readonly prompts?: IPromptRegistry;
  /** Plays the small Tier for `feedback.classify`; omit to leave those jobs pending. */
  readonly classifier?: IModelGateway;
  readonly clock?: FakeClock;
}

/**
 * The production worker wiring (`createWorker` with Reflection and inferred Feedback) over the eval
 * database. The clock starts an hour after the real now, so Turns made through the API are idle.
 */
export function createLearningWorker({
  db,
  reflection,
  prompts = fakePrompts(),
  classifier,
  clock = fakeClock(new SystemClock().now().getTime() + HOUR_MS),
}: LearningWorkerOptions) {
  const worker = createWorker({
    db,
    exporter: new InMemorySpanExporter(),
    jobLeaseMs: 30_000,
    lockLeaseMs: 30_000,
    clock,
    ids: new UlidGenerator(clock),
    onError: () => {},
    reflection: {
      gateway: reflection,
      prompts,
      embedder: new FakeEmbedder(),
      wantedVersion: EVAL_EMBEDDING_VERSION,
      writeConfig: loadMemoryWriteConfig({}),
      config: { windowTurns: WINDOW_TURNS, idleMs: 10 * MINUTE_MS },
      rapportDelta: DEFAULT_AFFECT_CONFIG.rapportDelta,
    },
    ...(classifier
      ? {
          feedback: {
            gateway: classifier,
            prompts: fakePrompts(),
            config: FEEDBACK_CONFIG,
            affect: DEFAULT_AFFECT_CONFIG,
          },
        }
      : {}),
  });
  return { ...worker, clock };
}

/** Seeds a live Semantic memory with a vector under the eval Embedding version. */
export async function seedSemantic(
  evalApp: EvalApp,
  userId: string,
  id: string,
  content: string,
  overrides: Partial<Memory> = {},
): Promise<Memory> {
  const memory: Memory = {
    id,
    userId,
    kind: "semantic",
    content,
    importance: 0.6,
    confidence: 0.9,
    provenance: { source: "user", turnId: null, traceId: "seed" },
    supersededBy: null,
    createdAt: isoAt(new SystemClock().now().getTime() - HOUR_MS),
    expiresAt: null,
    lastRecalledAt: null,
    ...overrides,
  };
  await evalApp.memories.setActiveVersion(EVAL_EMBEDDING_VERSION);
  const [embedding] = await evalApp.embedder.embed([content], EVAL_EMBEDDING_VERSION);
  await evalApp.memories.insertWithVectors(memory, [
    { version: EVAL_EMBEDDING_VERSION, embedding: embedding! },
  ]);
  return memory;
}

/** Each live (not superseded) Memory's content, from the table. */
export function liveContents(db: JuneDb): string[] {
  return db
    .rows("memories")
    .filter((r) => r.superseded_by === null)
    .map((r) => String(r.content))
    .sort();
}
