import { createWorker } from "@app/worker/main.ts";
import { COMPACTION_THRESHOLD, CONTEXT_WINDOW_TOKENS, defaultUserPolicy, loadRecallConfig, unattendedPolicy } from "@june/config";
import { PersonaProvider } from "@june/context";
import type { Budgets, IModelGateway, Schedule } from "@june/core";
import { FakeEmbedder, type FakeStep } from "@june/gateway";
import { InMemorySpanExporter } from "@june/obs";
import { FakeSandboxFactory } from "@june/sandbox";
import { SessionManager } from "@june/session";
import { SqliteMessageRepository, SqliteScheduleRepository, SqliteSessionRepository, SqliteUserRepository, type JuneDb } from "@june/store";

export const RUN_BUDGETS: Budgets = { maxSteps: 12, maxTokens: 60_000, maxCostUsd: 0.5, maxWallMs: 120_000, approvalTimeoutMs: 300_000 };
export const RUN_USAGE = { type: "usage", model: "fake", usage: { inputTokens: 2, outputTokens: 2 } } as const;
export const FIRE = "2026-03-01T10:00:00.000Z";
export const FIRE_MS = Date.parse(FIRE);

/** A scripted single-Step answer. */
export const answer = (text: string): readonly (readonly FakeStep[])[] => [[{ type: "delta", text }, RUN_USAGE]];

/** A fake clock the worker, its Scheduler and its alerts read. Tests move it by hand. */
export interface FakeClock {
  now: number;
  readonly read: () => number;
}
export function fakeClock(start: number): FakeClock {
  const clock = { now: start, read: () => clock.now };
  return clock;
}

export interface RunWorkerOptions {
  readonly db: JuneDb;
  readonly gateway: IModelGateway;
  readonly clock: FakeClock;
  readonly userId: string;
}

/** The production worker wiring (`createWorker` with `runs`) over the eval database; a restart is a second call. */
export async function createRunWorker({ db, gateway, clock, userId }: RunWorkerOptions) {
  await new SqliteUserRepository(db).upsert(userId, new Date(clock.now).toISOString());
  const worker = createWorker({
    db,
    exporter: new InMemorySpanExporter(),
    jobLeaseMs: 30_000,
    lockLeaseMs: 30_000,
    clock: clock.read,
    onError: () => {},
    runs: {
      gateway,
      embedder: new FakeEmbedder(),
      persona: await PersonaProvider.load("persona", async () => "persona"),
      recall: loadRecallConfig({}),
      historyTokens: 1000,
      inputMaxChars: 8000,
      sandboxes: new FakeSandboxFactory({}),
      policies: {
        user: defaultUserPolicy(RUN_BUDGETS),
        scheduler: unattendedPolicy("scheduler", RUN_BUDGETS),
        subagent: unattendedPolicy("subagent", RUN_BUDGETS),
      },
      outputMaxChars: 8192,
      prices: {},
      compaction: { windowTokens: CONTEXT_WINDOW_TOKENS, threshold: COMPACTION_THRESHOLD },
      warn: () => {},
    },
  });
  return { worker, scheduler: worker.scheduler! };
}

/** Seeds an active Schedule due at `FIRE`, with an origin Session for `userId`. */
export async function seedSchedule(db: JuneDb, userId: string, overrides: Partial<Schedule> = {}): Promise<Schedule> {
  await new SqliteUserRepository(db).upsert(userId, "2026-02-28T00:00:00.000Z");
  const sessions = new SessionManager(new SqliteSessionRepository(db), new SqliteMessageRepository(db));
  const origin = await sessions.create(userId, "api");
  const schedule: Schedule = {
    id: "sch1",
    userId,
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
