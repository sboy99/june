import { afterEach, expect, test } from "bun:test";

import { TEST_WINDOW } from "@app/api/shared/test-loop.ts";
import { defaultUserPolicy, loadRecallConfig, unattendedPolicy } from "@june/config";
import { SoulProvider } from "@june/context";
import {
  type Budgets,
  type Chunk,
  DAY_MS,
  fakeClock,
  fakeIds,
  type IModelGateway,
  type ModelRequest,
  RUN_JOB,
  type Schedule,
  type Tier,
} from "@june/core";
import { FakeEmbedder, FakeModelGateway, type FakeStep } from "@june/gateway";
import { InMemorySpanExporter } from "@june/obs";
import { FakeSandboxFactory } from "@june/sandbox";
import { SessionManager } from "@june/session";
import {
  JuneDb,
  SqliteJobStore,
  SqliteMemoryRepository,
  SqliteMessageRepository,
  SqliteScheduleRepository,
  SqliteSessionReader,
  SqliteSessionRepository,
  SqliteUserRepository,
} from "@june/store";

import { createWorker } from "./create-worker.ts";

const USER = "local";
const BUDGETS: Budgets = {
  maxSteps: 12,
  maxTokens: 60_000,
  maxCostUsd: 0.5,
  maxWallMs: 120_000,
  approvalTimeoutMs: 300_000,
};
const USAGE = { type: "usage", model: "fake", usage: { inputTokens: 2, outputTokens: 2 } } as const;
const FIRE = "2026-03-01T10:00:00.000Z";
const NOW = Date.parse(FIRE) + 20_000;
const VERSION = { model: "fake-embed", dim: 32 };

const dbs: JuneDb[] = [];
const clock = fakeClock(NOW);
afterEach(() => {
  clock.set(NOW);
  for (const db of dbs.splice(0)) db.close();
});

const answer = (text: string): readonly (readonly FakeStep[])[] => [
  [{ type: "delta", text }, USAGE],
];

interface Options {
  readonly gateway?: IModelGateway;
  readonly db?: JuneDb;
}

async function setup({
  gateway = FakeModelGateway.steps(answer("Inbox: 3 new mails.")),
  db,
}: Options = {}) {
  const database = db ?? JuneDb.open(":memory:");
  if (!db) dbs.push(database);
  await new SqliteUserRepository(database).upsert(USER, new Date(NOW).toISOString());
  const sessions = new SessionManager(
    new SqliteSessionRepository(database),
    new SqliteMessageRepository(database),
    fakeIds(),
    fakeClock(),
  );
  const sandboxes = new FakeSandboxFactory({});
  const worker = createWorker({
    ids: fakeIds(),
    db: database,
    exporter: new InMemorySpanExporter(),
    jobLeaseMs: 30_000,
    lockLeaseMs: 30_000,
    clock,
    onError: () => {},
    runs: {
      gateway,
      embedder: new FakeEmbedder(),
      soul: await SoulProvider.load("soul", async () => "soul"),
      recall: loadRecallConfig({}),
      window: TEST_WINDOW,
      inputMaxChars: 8000,
      sandboxes,
      policies: {
        user: defaultUserPolicy(BUDGETS),
        scheduler: unattendedPolicy("scheduler", BUDGETS),
        subagent: unattendedPolicy("subagent", BUDGETS),
      },
      outputMaxChars: 8192,
      prices: {},
      warn: () => {},
    },
  });
  return { db: database, sessions, sandboxes, worker };
}

type Setup = Awaited<ReturnType<typeof setup>>;

async function addSchedule(env: Setup, overrides: Partial<Schedule> = {}): Promise<Schedule> {
  const origin = await env.sessions.create(USER, "api");
  const schedule: Schedule = {
    id: "sch1",
    userId: USER,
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
  await new SqliteScheduleRepository(env.db).insert(schedule);
  return schedule;
}

const rowsOf = (db: JuneDb, table: string) => db.rows(table);

test("a due Schedule runs in a fresh scheduler Session and its result reaches the origin Session", async () => {
  const env = await setup();
  const schedule = await addSchedule(env);

  expect(await env.worker.scheduler!.tick(NOW)).toBe(1);
  await env.worker.runner.drain();

  const runs = rowsOf(env.db, "runs");
  expect(runs).toHaveLength(1);
  expect(runs[0]).toMatchObject({
    user_id: USER,
    schedule_id: "sch1",
    status: "succeeded",
    fire_time: FIRE,
  });
  const runSession = (await new SqliteSessionRepository(env.db).findById(
    USER,
    String(runs[0]!.session_id),
  ))!;
  expect(runSession.channel).toBe("scheduler");
  expect(runSession.id).not.toBe(schedule.originSessionId);
  const delivered = await env.sessions.history(USER, schedule.originSessionId);
  expect(delivered).toHaveLength(1);
  expect(delivered[0]).toMatchObject({
    role: "assistant",
    kind: "scheduled_result",
    content: "Inbox: 3 new mails.",
  });
  const runMessages = await env.sessions.history(USER, runSession.id);
  expect(runMessages.map((m) => [m.role, m.content])).toEqual([
    ["user", "summarize my inbox"],
    ["assistant", "Inbox: 3 new mails."],
  ]);
});

test("a restart between the tick and the run still delivers exactly once", async () => {
  const first = await setup();
  const schedule = await addSchedule(first);
  await first.worker.scheduler!.tick(NOW);
  // The worker restarts before it claims the Job: a second worker over the same database.
  const second = await setup({ db: first.db });

  await second.worker.scheduler!.tick(NOW + 15_000);
  await second.worker.runner.drain();
  await second.worker.scheduler!.tick(NOW + 30_000);
  await second.worker.runner.drain();

  expect(rowsOf(first.db, "runs")).toHaveLength(1);
  expect(await first.sessions.history(USER, schedule.originSessionId)).toHaveLength(1);
});

test("a Job whose Schedule was deleted skips itself with an audit row", async () => {
  const env = await setup();
  await addSchedule(env);
  await env.worker.scheduler!.tick(NOW);
  await new SqliteScheduleRepository(env.db).delete(USER, "sch1");

  await env.worker.runner.drain();

  expect(rowsOf(env.db, "runs")).toHaveLength(0);
  expect(rowsOf(env.db, "audit_log").filter((r) => r.action === "run.skipped")).toHaveLength(1);
  expect(rowsOf(env.db, "jobs")[0]).toMatchObject({ status: "done" });
});

test("a Job whose Schedule was paused skips itself with an audit row", async () => {
  const env = await setup();
  const schedule = await addSchedule(env);
  await env.worker.scheduler!.tick(NOW);
  await new SqliteScheduleRepository(env.db).setStatus(USER, "sch1", "paused");

  await env.worker.runner.drain();

  expect(rowsOf(env.db, "runs")).toHaveLength(0);
  expect(rowsOf(env.db, "audit_log").filter((r) => r.action === "run.skipped")).toHaveLength(1);
  expect(await env.sessions.history(USER, schedule.originSessionId)).toHaveLength(0);
});

test("Recall is on and Extraction is off for a Run", async () => {
  const gateway = FakeModelGateway.steps(answer("done"));
  const env = await setup({ gateway });
  await addSchedule(env, { prompt: "what is my favorite editor" });
  const memories = new SqliteMemoryRepository(env.db);
  const embedder = new FakeEmbedder();
  const [embedding] = await embedder.embed(["favorite editor is neovim"], VERSION);
  await memories.insertWithVectors(
    {
      id: "m1",
      userId: USER,
      kind: "semantic",
      content: "favorite editor is neovim",
      importance: 0.5,
      confidence: 0.9,
      provenance: { source: "user", turnId: null, traceId: "t" },
      supersededBy: null,
      createdAt: new Date(NOW - DAY_MS).toISOString(),
      expiresAt: null,
      lastRecalledAt: null,
    },
    [{ version: VERSION, embedding: embedding! }],
  );
  await memories.setActiveVersion(VERSION);

  await env.worker.scheduler!.tick(NOW);
  await env.worker.runner.drain();

  const sent = gateway.calls[0]!.request.messages.map((m) => m.content).join("\n");
  expect(sent).toContain("neovim");
  expect(rowsOf(env.db, "jobs").filter((j) => j.kind === "memory.extract")).toHaveLength(0);
});

test("a risky Tool call is denied without an Approval and the Run ends denied", async () => {
  const gateway = FakeModelGateway.steps([
    [{ type: "tool_call", callId: "c1", toolName: "shell", args: { command: "ls" } }, USAGE],
    [{ type: "delta", text: "could not list" }, USAGE],
  ]);
  const env = await setup({ gateway });
  await addSchedule(env);

  await env.worker.scheduler!.tick(NOW);
  await env.worker.runner.drain();

  expect(rowsOf(env.db, "runs")[0]).toMatchObject({ status: "denied" });
  expect(rowsOf(env.db, "tool_calls")[0]).toMatchObject({ tool: "shell", verdict: "deny" });
  expect(rowsOf(env.db, "approvals")).toHaveLength(0);
});

test("a Loop that stops on a budget fails the Run and is not retried", async () => {
  const loopForever = Array.from({ length: 40 }, (_, i) => [
    { type: "tool_call", callId: `c${i}`, toolName: "files.list", args: { path: "." } } as const,
    USAGE,
  ]);
  const env = await setup({ gateway: FakeModelGateway.steps(loopForever) });
  await addSchedule(env);

  await env.worker.scheduler!.tick(NOW);
  await env.worker.runner.drain();

  expect(rowsOf(env.db, "runs")[0]).toMatchObject({ status: "failed" });
  expect(String(rowsOf(env.db, "runs")[0]!.error)).toContain("budget_steps");
  expect(rowsOf(env.db, "jobs")[0]).toMatchObject({ status: "done", attempts: 1 });
});

/** Holds the first model call until released, so a test can look at the queue mid-Run. */
class GatedGateway implements IModelGateway {
  inFlight = 0;
  maxInFlight = 0;
  release: () => void = () => {};
  private readonly gate = new Promise<void>((resolve) => (this.release = resolve));
  entered: () => void = () => {};
  readonly started = new Promise<void>((resolve) => (this.entered = resolve));

  public async *stream(_request: ModelRequest, _tier: Tier): AsyncGenerator<Chunk> {
    this.inFlight += 1;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    this.entered();
    await this.gate;
    this.inFlight -= 1;
    yield { type: "delta", text: "ok" };
    yield USAGE;
  }
}

test("one Run per user at a time: a second due Run waits as a pending Job", async () => {
  const gateway = new GatedGateway();
  const env = await setup({ gateway });
  await addSchedule(env, { id: "a" });
  await addSchedule(env, { id: "b" });
  await env.worker.scheduler!.tick(NOW);

  const draining = env.worker.runner.drain();
  await gateway.started;

  const statuses = rowsOf(env.db, "jobs")
    .map((j) => j.status)
    .toSorted();
  expect(statuses).toEqual(["pending", "running"]);
  gateway.release();
  expect(await draining).toBe(2);
  expect(gateway.maxInFlight).toBe(1);
  expect(rowsOf(env.db, "runs").map((r) => r.status)).toEqual(["succeeded", "succeeded"]);
});

test("a Loop failure is retried, and the retry reuses the Run and its Session", async () => {
  const gateway = FakeModelGateway.steps([
    [{ fail: new Error("model down") }],
    [{ type: "delta", text: "back" }, USAGE],
  ]);
  const env = await setup({ gateway });
  const schedule = await addSchedule(env);
  await env.worker.scheduler!.tick(NOW);

  await env.worker.runner.drain();
  expect(rowsOf(env.db, "runs")[0]).toMatchObject({ status: "running" });
  expect(rowsOf(env.db, "jobs")[0]).toMatchObject({ status: "pending", attempts: 1 });

  clock.advance(5_000);
  await env.worker.runner.drain();

  expect(rowsOf(env.db, "runs")).toHaveLength(1);
  expect(rowsOf(env.db, "runs")[0]).toMatchObject({ status: "succeeded" });
  expect(rowsOf(env.db, "sessions").filter((r) => r.channel === "scheduler")).toHaveLength(1);
  expect(
    (await env.sessions.history(USER, schedule.originSessionId)).map((m) => m.content),
  ).toEqual(["back"]);
});

test("a Run whose attempts are exhausted is marked failed", async () => {
  const fail = [{ fail: new Error("model down") }] as const;
  const env = await setup({ gateway: FakeModelGateway.steps([fail, fail, fail]) });
  await addSchedule(env);
  await env.worker.scheduler!.tick(NOW);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    await env.worker.runner.drain();
    clock.advance(10_000);
  }

  expect(rowsOf(env.db, "runs")[0]).toMatchObject({ status: "failed" });
  expect(rowsOf(env.db, "jobs")[0]).toMatchObject({ status: "failed", attempts: 3 });
});

const alertsOf = (db: JuneDb) => rowsOf(db, "audit_log").filter((r) => r.action === "run.alerted");

test("a budget stop alerts once in the origin Session and is not retried", async () => {
  const loopForever = Array.from({ length: 40 }, (_, i) => [
    {
      type: "tool_call",
      callId: `c${i}`,
      toolName: "files.list",
      args: { path: "secret-dir" },
    } as const,
    USAGE,
  ]);
  const env = await setup({ gateway: FakeModelGateway.steps(loopForever) });
  const schedule = await addSchedule(env);

  await env.worker.scheduler!.tick(NOW);
  await env.worker.runner.drain();

  expect(alertsOf(env.db)).toHaveLength(1);
  const history = await env.sessions.history(USER, schedule.originSessionId);
  expect(history).toHaveLength(1);
  expect(history[0]!.content).toContain("budget_steps");
  expect(history[0]!.kind).toBe("error");
  expect(history[0]!.content).not.toContain("secret-dir");
  expect(rowsOf(env.db, "jobs")[0]).toMatchObject({ status: "done", attempts: 1 });
});

test("a denied risky Tool call alerts once with tool names and counts, and the Run ends denied", async () => {
  const gateway = FakeModelGateway.steps([
    [
      { type: "tool_call", callId: "c1", toolName: "shell", args: { command: "ls hidden-arg" } },
      { type: "tool_call", callId: "c2", toolName: "shell", args: { command: "pwd" } },
      USAGE,
    ],
    [{ type: "delta", text: "could not list" }, USAGE],
  ]);
  const env = await setup({ gateway });
  const schedule = await addSchedule(env);

  await env.worker.scheduler!.tick(NOW);
  await env.worker.runner.drain();

  expect(rowsOf(env.db, "runs")[0]).toMatchObject({ status: "denied" });
  expect(alertsOf(env.db)).toHaveLength(1);
  const history = await env.sessions.history(USER, schedule.originSessionId);
  expect(history.map((m) => m.kind)).toEqual(["scheduled_result", "warn"]);
  const alert = history[1]!.content;
  expect(alert).toContain("shell x2");
  expect(alert).not.toContain("hidden-arg");
});

test("a Run that fails on every attempt alerts once, not once per retry", async () => {
  const fail = [{ fail: new Error("model down sk-secret") }] as const;
  const env = await setup({ gateway: FakeModelGateway.steps([fail, fail, fail]) });
  const schedule = await addSchedule(env);
  await env.worker.scheduler!.tick(NOW);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    await env.worker.runner.drain();
    clock.advance(10_000);
  }

  expect(alertsOf(env.db)).toHaveLength(1);
  const history = await env.sessions.history(USER, schedule.originSessionId);
  expect(history).toHaveLength(1);
  expect(history[0]!.content).not.toContain("sk-secret");
  expect(history[0]!.kind).toBe("error");
  const [listed] = await new SqliteSessionReader(env.db).listSessions(USER, {
    after: null,
    limit: 1,
  });
  expect(listed).toMatchObject({ id: schedule.originSessionId, failed: true });
});

test("a Loop failure that a retry recovers from raises no alert", async () => {
  const gateway = FakeModelGateway.steps([
    [{ fail: new Error("model down") }],
    [{ type: "delta", text: "back" }, USAGE],
  ]);
  const env = await setup({ gateway });
  await addSchedule(env);
  await env.worker.scheduler!.tick(NOW);
  await env.worker.runner.drain();
  clock.advance(5_000);
  await env.worker.runner.drain();

  expect(alertsOf(env.db)).toHaveLength(0);
});

test("a Run asked for by hand runs a paused Schedule and leaves its next fire time", async () => {
  const env = await setup();
  await addSchedule(env, { status: "paused", nextRunAt: "2026-03-02T10:00:00.000Z" });
  const payload = { userId: USER, scheduleId: "sch1", fireTime: FIRE, manualId: "m1" };
  await new SqliteJobStore(env.db).insert({
    id: "schedule.run:sch1:manual:m1",
    kind: RUN_JOB,
    payload: JSON.stringify(payload),
    maxAttempts: 3,
    runAt: NOW,
    now: NOW,
  });

  await env.worker.runner.drain();

  expect(rowsOf(env.db, "runs")).toMatchObject([{ id: "run:sch1:manual:m1", status: "succeeded" }]);
  expect(rowsOf(env.db, "schedules")).toMatchObject([
    { status: "paused", next_run_at: "2026-03-02T10:00:00.000Z" },
  ]);
});

test("a Run whose reply Gate 4 cuts stores and alerts the Turn module's error", async () => {
  const pem = `-----BEGIN PRIVATE KEY-----\n${"QUJD".repeat(60)}\n-----END PRIVATE KEY-----`;
  // In small deltas: the guard can only cut a match that outgrows what it holds back.
  const cut: FakeStep[] = [...pem.matchAll(/[\s\S]{1,10}/g)].map(([text]) => ({
    type: "delta",
    text,
  }));
  cut.push(USAGE);
  const env = await setup({ gateway: FakeModelGateway.steps([cut, cut, cut]) });
  const schedule = await addSchedule(env);
  await env.worker.scheduler!.tick(NOW);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    await env.worker.runner.drain();
    clock.advance(10_000);
  }

  expect(String(rowsOf(env.db, "runs")[0]!.error)).toStartWith("ReplyBlockedError: ");
  const [alert] = await env.sessions.history(USER, schedule.originSessionId);
  expect(alert!.content).toContain("ReplyBlockedError after 3 attempts");
});
