import { afterEach, beforeEach, expect, test } from "bun:test";

import { REFLECTION_JOB } from "@june/core";
import type { Feedback } from "@june/core";
import { FakeModelGateway } from "@june/gateway";
import { reflectionJobId } from "@june/reflection";
import { JuneDb } from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";
import { chatTurn } from "../support/extraction.ts";
import {
  createLearningWorker,
  jsonReply,
  liveContents,
  proposal,
  seedSemantic,
} from "../support/learning.ts";
import { surfacesContaining, tableText } from "../support/memory-scan.ts";

const USER_ID = "learner";
const USAGE = { type: "usage", model: "fake", usage: { inputTokens: 1, outputTokens: 1 } } as const;
const REPLY = [{ type: "delta", text: "ok" }, USAGE] as const;
const ENVELOPE = {
  userId: "system",
  sessionId: "job",
  traceId: "t",
  principal: "scheduler",
} as const;

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

/** Two Turns through the API: a Window the worker's Reflection trigger finds due. */
async function twoTurns(first = "I live in Pune.", second = "Please keep answers short.") {
  const evalApp = await createEvalApp({
    db,
    userId: USER_ID,
    gateway: FakeModelGateway.steps([REPLY, REPLY]),
  });
  const one = await chatTurn(evalApp, first);
  const two = await chatTurn(evalApp, second);
  return { evalApp, turnIds: [one.turnId, two.turnId] as const };
}

const correction = (turnId: string, createdAt = new Date().toISOString()): Feedback => ({
  id: `fb-${turnId}`,
  userId: USER_ID,
  turnId,
  kind: "correction",
  createdAt,
});

const reflectOnce = async (worker: ReturnType<typeof createLearningWorker>) => {
  const queued = await worker.reflection!.trigger.sweep();
  await worker.runner.drain();
  return queued;
};

const FIRST = jsonReply({
  facts: [proposal("Lives in Pune.")],
  lessons: [proposal("Prefers short answers.", ["t1", "t2"])],
  userModel: proposal("An engineer in Pune who likes brevity.", ["t2"]),
});

test("exit 1: Reflection run twice on the same Window gives the same result and asks the model once", async () => {
  await twoTurns();
  const reflectionModel = FakeModelGateway.steps([FIRST, FIRST]);
  const worker = createLearningWorker({ db, reflection: reflectionModel });
  await reflectOnce(worker);
  const before = {
    memories: db.rows("memories"),
    runs: db.rows("reflection_runs"),
    ops: db.rows("memory_ops"),
  };
  const original = (await worker.queue.get(await reflectionJobId(USER_ID, await windowTurnIds())))!;

  // The same Window arrives again under a different job id, as a redelivery or a manual rerun would.
  await worker.reflection!.reflector.handle({ ...original, id: "rerun", attempts: 2 }, ENVELOPE);
  await worker.reflection!.trigger.sweep();
  await worker.runner.drain();

  expect(db.rows("memories")).toEqual(before.memories);
  expect(db.rows("reflection_runs")).toEqual(before.runs);
  expect(db.rows("memory_ops")).toEqual(before.ops);
  expect(reflectionModel.calls).toHaveLength(1);
  expect(before.runs).toHaveLength(1);
  expect(before.runs[0]).toMatchObject({ status: "done", user_id: USER_ID });
  expect(original.kind).toBe(REFLECTION_JOB);
});

/** The first Window's Turn ids, in order, as the trigger fixed them. */
async function windowTurnIds(): Promise<readonly string[]> {
  return db
    .rows("messages")
    .filter((m) => m.role === "user")
    .map((m) => String(m.id));
}

test("exit 2: a seeded Correction supersedes the conflicting fact within one cycle", async () => {
  const { evalApp, turnIds } = await twoTurns("I live in Pune.", "Actually I moved to Mumbai.");
  // Newest first is the order the model sees: the city is `m1`.
  await seedSemantic(evalApp, USER_ID, "pet", "The user keeps a pet axolotl.", {
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await seedSemantic(evalApp, USER_ID, "city", "The user lives in Pune.", {
    createdAt: "2026-01-02T00:00:00.000Z",
  });
  await evalApp.feedback.insert(correction(turnIds[1]));
  const reflection = FakeModelGateway.steps([
    jsonReply({
      facts: [],
      lessons: [],
      userModel: null,
      corrections: [proposal("The user lives in Mumbai.", ["t2"], { target: "m1" })],
    }),
  ]);
  const worker = createLearningWorker({ db, reflection });

  await reflectOnce(worker);

  expect(liveContents(db)).toEqual(["The user keeps a pet axolotl.", "The user lives in Mumbai."]);
  const old = await evalApp.memories.findById(USER_ID, "city");
  expect(old?.supersededBy).not.toBeNull();
  const [run] = db.rows("reflection_runs");
  expect(JSON.parse(String(run!.diff)).superseded).toEqual(["city"]);
});

test("exit 2: a Correction that matches no Memory writes nothing", async () => {
  const { evalApp, turnIds } = await twoTurns("I live in Pune.", "Actually I moved to Mumbai.");
  await seedSemantic(evalApp, USER_ID, "pet", "The user keeps a pet axolotl.");
  await evalApp.feedback.insert(correction(turnIds[1]));
  const reflection = FakeModelGateway.steps([
    jsonReply({
      facts: [],
      lessons: [],
      userModel: null,
      corrections: [proposal("The user lives in Mumbai.", ["t2"], { target: "m9" })],
    }),
  ]);

  await reflectOnce(createLearningWorker({ db, reflection }));

  expect(liveContents(db)).toEqual(["The user keeps a pet axolotl."]);
});

test("exit 5: no secret or raw PII in Reflection output, memory table, op log, audit log or run diff", async () => {
  await twoTurns();
  const SECRET = "sk-abcdefghijklmnopqrstuvwxyz123456";
  const EMAIL = "jane.doe@example.com";
  const reflection = FakeModelGateway.steps([
    jsonReply({
      facts: [
        proposal(`Their key is ${SECRET}.`),
        proposal(`Reach them at ${EMAIL}.`),
        proposal("Likes hiking."),
      ],
      lessons: [proposal(`Never echo ${SECRET}.`, ["t1"])],
      userModel: proposal(`Mail ${EMAIL} for anything.`, ["t2"]),
    }),
  ]);

  await reflectOnce(createLearningWorker({ db, reflection }));

  const surfaces = tableText(db, [
    "memories",
    "memory_fts",
    "memory_ops",
    "audit_log",
    "reflection_runs",
    "jobs",
  ]);
  expect(surfacesContaining(surfaces, [SECRET, EMAIL, "jane.doe"])).toEqual([]);
  expect(liveContents(db)).toContain("Likes hiking.");
});

test("exit 6: a Reflection never runs while the user's lock is held, and writes nothing", async () => {
  await twoTurns();
  const worker = createLearningWorker({ db, reflection: FakeModelGateway.steps([FIRST]) });
  await worker.reflection!.trigger.sweep();
  const job = (await worker.queue.get(await reflectionJobId(USER_ID, await windowTurnIds())))!;
  const rival = createLearningWorker({ db, reflection: FakeModelGateway.steps([]) });

  expect(await rival.lock.tryAcquire(`reflection:${USER_ID}`)).toBe(true);
  const blocked = worker.reflection!.reflector.handle(job, ENVELOPE);

  await expect(blocked).rejects.toThrow("another Reflection holds");
  expect(db.rows("memories")).toEqual([]);
  expect(db.rows("reflection_runs")).toEqual([]);
  await rival.lock.release(`reflection:${USER_ID}`);
  await worker.runner.drain();
  expect(db.rows("reflection_runs")).toHaveLength(1);
});
