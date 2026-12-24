import { TEST_WINDOW } from "@app/api/shared/test-loop.ts";
import { createWorker } from "@app/worker/create-worker.ts";
import {
  defaultUserPolicy,
  loadRecallConfig,
  type ToolsetConfig,
  unattendedPolicy,
} from "@june/config";
import { SoulProvider } from "@june/context";
import type {
  Budgets,
  ContextWindow,
  FakeClock,
  IModelGateway,
  Policy,
  Schedule,
} from "@june/core";
import { FakeEmbedder, type FakeStep } from "@june/gateway";
import { FanOutSpanExporter, InMemorySpanExporter } from "@june/obs";
import { SystemClock, UlidGenerator } from "@june/platform";
import { FakeSandboxFactory } from "@june/sandbox";
import { SessionManager } from "@june/session";
import {
  type JuneDb,
  SqliteMessageRepository,
  SqliteScheduleRepository,
  SqliteSessionRepository,
  SqliteTraceStore,
  SqliteUserRepository,
} from "@june/store";

import { storingSpans } from "./extraction.ts";

export const RUN_BUDGETS: Budgets = {
  maxSteps: 12,
  maxTokens: 60_000,
  maxCostUsd: 0.5,
  maxWallMs: 120_000,
  approvalTimeoutMs: 300_000,
};
export const RUN_USAGE = {
  type: "usage",
  model: "fake",
  usage: { inputTokens: 2, outputTokens: 2 },
} as const;
export const FIRE = "2026-03-01T10:00:00.000Z";
export const FIRE_MS = Date.parse(FIRE);

/** A scripted single-Step answer. */
export const answer = (text: string): readonly (readonly FakeStep[])[] => [
  [{ type: "delta", text }, RUN_USAGE],
];

export interface RunWorkerOptions {
  readonly db: JuneDb;
  readonly gateway: IModelGateway;
  readonly clock: FakeClock;
  readonly userId: string;
  /** The `main` Tier window; defaults to `TEST_WINDOW`. */
  readonly window?: ContextWindow;
  /** Replaces the scheduler Policy. */
  readonly schedulerPolicy?: Policy;
  /** Turns on toolset selection for Runs. */
  readonly toolsets?: ToolsetConfig;
}

/** The production worker wiring (`createWorker` with `runs`) over the eval database; a restart is a second call. */
export async function createRunWorker({
  db,
  gateway,
  clock,
  userId,
  window = TEST_WINDOW,
  schedulerPolicy,
  toolsets,
}: RunWorkerOptions) {
  await new SqliteUserRepository(db).upsert(userId, clock.now().toISOString());
  const worker = createWorker({
    db,
    exporter: storingSpans(db, new InMemorySpanExporter()),
    jobLeaseMs: 30_000,
    lockLeaseMs: 30_000,
    clock,
    ids: new UlidGenerator(clock),
    onError: () => {},
    runs: {
      gateway,
      embedder: new FakeEmbedder(),
      soul: await SoulProvider.load("soul", async () => "soul"),
      recall: loadRecallConfig({}),
      window: { ...TEST_WINDOW, ...window },
      inputMaxChars: 8000,
      sandboxes: new FakeSandboxFactory({}),
      policies: {
        user: defaultUserPolicy(RUN_BUDGETS),
        scheduler: schedulerPolicy ?? unattendedPolicy("scheduler", RUN_BUDGETS),
        subagent: unattendedPolicy("subagent", RUN_BUDGETS),
      },
      outputMaxChars: 8192,
      prices: {},
      warn: () => {},
      ...(toolsets ? { toolsets } : {}),
    },
  });
  return { worker, scheduler: worker.scheduler! };
}

/** Seeds an active Schedule due at `FIRE`, with an origin Session for `userId`. */
export async function seedSchedule(
  db: JuneDb,
  userId: string,
  overrides: Partial<Schedule> = {},
): Promise<Schedule> {
  await new SqliteUserRepository(db).upsert(userId, "2026-02-28T00:00:00.000Z");
  const sessions = new SessionManager(
    new SqliteSessionRepository(db),
    new SqliteMessageRepository(db),
    new UlidGenerator(new SystemClock()),
    new SystemClock(),
  );
  const origin = await sessions.create(userId, "api");
  const schedule: Schedule = {
    id: "sch1",
    userId,
    name: "Wind",
    cron: "0 10 * * *",
    timezone: "UTC",
    prompt: "summarize my inbox",
    originSessionId: origin.id,
    status: "active",
    nextRunAt: FIRE,
    createdAt: "2026-02-28T10:00:00.000Z",
    ...overrides,
  };
  await new SqliteScheduleRepository(db).insert(schedule);
  return schedule;
}
