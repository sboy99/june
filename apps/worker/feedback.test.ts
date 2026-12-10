import { afterEach, expect, test } from "bun:test";

import { DEFAULT_AFFECT_CONFIG } from "@june/config";
import {
  fakeClock,
  fakeIds,
  fakePrompts,
  FEEDBACK_CLASSIFY_JOB,
  feedbackClassifyJobId,
} from "@june/core";
import type { Message } from "@june/core";
import { FakeModelGateway, type FakeStep } from "@june/gateway";
import { InMemorySpanExporter } from "@june/obs";
import {
  JuneDb,
  SqliteAffectRepository,
  SqliteFeedbackRepository,
  SqliteMessageRepository,
  SqliteSessionRepository,
  SqliteUserRepository,
} from "@june/store";

import { createWorker } from "./create-worker.ts";

const USER = "local";
const T0 = Date.parse("2026-01-01T00:00:00.000Z");
const MINUTE = 60_000;
const at = (minutes: number): string => new Date(T0 + minutes * MINUTE).toISOString();
const USAGE = {
  type: "usage",
  model: "small-fake",
  usage: { inputTokens: 1, outputTokens: 1 },
} as const;
const CONFIG = { abandonMs: 30 * MINUTE, minConfidence: 0.7, abandonLookbackMs: 24 * 60 * MINUTE };

const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

const verdict = (label: string, confidence: number): readonly FakeStep[] => [
  { type: "delta", text: JSON.stringify({ label, confidence }) },
  USAGE,
];

async function setup(replies: readonly (readonly FakeStep[])[]) {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  await new SqliteUserRepository(db).upsert(USER, at(0));
  await new SqliteSessionRepository(db).insert({
    id: "s1",
    userId: USER,
    channel: "api",
    createdAt: at(0),
  });
  const messages = new SqliteMessageRepository(db);
  const addTurn = async (n: number, minutes: number): Promise<void> => {
    const base = {
      sessionId: "s1",
      userId: USER,
      kind: "chat",
      redactions: [],
      partial: false,
      traceId: `trace${n}`,
    } as const;
    const user: Message = {
      ...base,
      id: `u${n}`,
      role: "user",
      content: `question ${n}`,
      createdAt: at(minutes),
    };
    const assistant: Message = {
      ...base,
      id: `a${n}`,
      role: "assistant",
      content: `answer ${n}`,
      createdAt: at(minutes + 0.01),
    };
    await messages.insert(user);
    await messages.insert(assistant);
  };
  const clock = fakeClock(T0 + 5 * MINUTE);
  const gateway = FakeModelGateway.steps(replies);
  const worker = createWorker({
    ids: fakeIds(),
    db,
    exporter: new InMemorySpanExporter(),
    jobLeaseMs: 30_000,
    lockLeaseMs: 30_000,
    clock,
    onError: () => {},
    feedback: { gateway, prompts: fakePrompts(), config: CONFIG, affect: DEFAULT_AFFECT_CONFIG },
  });
  const enqueue = (turnId: string, id = feedbackClassifyJobId(turnId)) =>
    worker.queue.enqueue(FEEDBACK_CLASSIFY_JOB, {
      id,
      payload: { principal: "user", userId: USER, sessionId: "s1", turnId, traceId: "t" },
    });
  const feedback = () => new SqliteFeedbackRepository(db);
  const affect = () => new SqliteAffectRepository(db).get(USER);
  return { worker, addTurn, clock, enqueue, feedback, affect };
}

test("a feedback.classify job records a Correction and lowers trust once, even when the Turn is classified again", async () => {
  const { worker, addTurn, enqueue, feedback, affect } = await setup([
    verdict("correction", 0.9),
    verdict("correction", 0.9),
  ]);
  await addTurn(1, 0);
  await addTurn(2, 1);

  await enqueue("u2");
  await worker.runner.drain();
  await enqueue("u2", "feedback.classify:u2:replay");
  await worker.runner.drain();

  expect((await feedback().listByTurn(USER, "u2")).map((f) => f.kind)).toEqual(["correction"]);
  expect((await affect())?.trust).toBeCloseTo(
    0.5 + DEFAULT_AFFECT_CONFIG.deltas.correction.trust,
    5,
  );
});

test("the Abandon sweep records one Abandon after the idle timeout and lowers mood", async () => {
  const { worker, addTurn, clock, feedback, affect } = await setup([]);
  await addTurn(1, 0);

  clock.set(T0 + 20 * MINUTE);
  expect(await worker.feedback!.abandon.sweep()).toBe(0);
  clock.set(T0 + 40 * MINUTE);
  expect(await worker.feedback!.abandon.sweep()).toBe(1);
  expect(await worker.feedback!.abandon.sweep()).toBe(0);

  expect((await feedback().listByTurn(USER, "u1")).map((f) => f.kind)).toEqual(["abandon"]);
  expect((await affect())?.mood).toBeCloseTo(DEFAULT_AFFECT_CONFIG.deltas.abandon.mood, 5);
});

test("a worker without feedback deps leaves classify jobs pending", async () => {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  const worker = createWorker({
    clock: fakeClock(Date.now()),
    ids: fakeIds(),
    db,
    exporter: new InMemorySpanExporter(),
    jobLeaseMs: 30_000,
    lockLeaseMs: 30_000,
  });

  expect(worker.feedback).toBeUndefined();
});
