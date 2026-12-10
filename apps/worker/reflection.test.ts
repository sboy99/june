import { afterEach, expect, test } from "bun:test";

import { loadMemoryWriteConfig } from "@june/config";
import { fakeClock, fakeIds, fakePrompts, REFLECTION_JOB } from "@june/core";
import type { Message } from "@june/core";
import { FakeEmbedder, FakeModelGateway, type FakeStep } from "@june/gateway";
import { InMemorySpanExporter } from "@june/obs";
import { reflectionJobId } from "@june/reflection";
import {
  JuneDb,
  SqliteMessageRepository,
  SqliteSessionRepository,
  SqliteUserRepository,
} from "@june/store";

import { createWorker } from "./create-worker.ts";

const USER = "local";
const T0 = Date.parse("2026-01-01T00:00:00.000Z");
const at = (seconds: number): string => new Date(T0 + seconds * 1000).toISOString();
const VERSION = { model: "fake-embed", dim: 32 };
const USAGE = {
  type: "usage",
  model: "small-fake",
  usage: { inputTokens: 1, outputTokens: 1 },
} as const;

const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

const reply = (output: unknown): readonly FakeStep[] => [
  { type: "delta", text: JSON.stringify(output) },
  USAGE,
];

const proposal = (content: string, turns: readonly string[] = ["t1"]) => ({
  content,
  importance: 0.7,
  supportingTurns: turns,
});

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
  const addTurn = async (n: number, seconds: number): Promise<void> => {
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
      createdAt: at(seconds),
    };
    const assistant: Message = {
      ...base,
      id: `a${n}`,
      role: "assistant",
      content: `answer ${n}`,
      createdAt: at(seconds + 1),
    };
    await messages.insert(user);
    await messages.insert(assistant);
  };
  const gateway = FakeModelGateway.steps(replies);
  const clock = fakeClock(T0 + 3_600_000);
  const worker = createWorker({
    ids: fakeIds(),
    db,
    exporter: new InMemorySpanExporter(),
    jobLeaseMs: 30_000,
    lockLeaseMs: 30_000,
    clock,
    onError: () => {},
    reflection: {
      gateway,
      prompts: fakePrompts(),
      embedder: new FakeEmbedder(),
      wantedVersion: VERSION,
      writeConfig: loadMemoryWriteConfig({}),
      config: { windowTurns: 2, idleMs: 600_000 },
      rapportDelta: 0.02,
    },
  });
  const live = () =>
    (
      db.rows("memories") as unknown as {
        content: string;
        superseded_by: string | null;
        provenance: string;
      }[]
    ).map((r) => ({
      ...r,
      tag: (JSON.parse(r.provenance) as { reflectionTag?: string }).reflectionTag,
    }));
  return { db, addTurn, gateway, worker, clock, live };
}

const FIRST = reply({
  facts: [proposal("Lives in Pune.")],
  lessons: [proposal("Prefers short answers.", ["t1", "t2"])],
  userModel: proposal("An engineer in Pune who likes brevity.", ["t2"]),
});

test("a due Window is reflected into facts, a Lesson and a user model, each with Reflection provenance", async () => {
  const { worker, addTurn, live } = await setup([FIRST]);
  await addTurn(1, 0);
  await addTurn(2, 10);

  const queued = await worker.reflection!.trigger.sweep();
  await worker.runner.drain();

  expect(queued).toBe(1);
  expect(
    live()
      .map((m) => m.tag)
      .sort(),
  ).toEqual(["fact", "lesson", "user_model"]);
  const rows = live();
  expect(rows.every((r) => JSON.parse(r.provenance).source === "reflection")).toBe(true);
  expect(await worker.reflection!.trigger.check(USER)).toBe("waiting");
});

test("running Reflection again on the same Window changes nothing and asks the model nothing", async () => {
  const { worker, addTurn, db, gateway, live } = await setup([FIRST]);
  await addTurn(1, 0);
  await addTurn(2, 10);
  await worker.reflection!.trigger.sweep();
  await worker.runner.drain();
  const before = {
    memories: live(),
    runs: db.rows("reflection_runs"),
    calls: gateway.calls.length,
  };
  const jobId = await reflectionJobId(USER, ["u1", "u2"]);
  const job = (await worker.queue.get(jobId))!;

  await worker.reflection!.reflector.handle(job, {
    userId: "system",
    sessionId: "job",
    traceId: "t",
    principal: "scheduler",
  });

  expect(live()).toEqual(before.memories);
  expect(db.rows("reflection_runs")).toEqual(before.runs);
  expect(gateway.calls).toHaveLength(before.calls);
  expect(job.kind).toBe(REFLECTION_JOB);
});

test("the next cycle's user model supersedes the previous one", async () => {
  const second = reply({
    facts: [],
    lessons: [],
    userModel: proposal("An engineer in Pune, now into Bun.", ["t1"]),
  });
  const { worker, addTurn, live } = await setup([FIRST, second]);
  await addTurn(1, 0);
  await addTurn(2, 10);
  await worker.reflection!.trigger.sweep();
  await worker.runner.drain();
  await addTurn(3, 20);
  await addTurn(4, 30);

  await worker.reflection!.trigger.sweep();
  await worker.runner.drain();

  const models = live().filter((m) => m.tag === "user_model");
  expect(models).toHaveLength(2);
  expect(models.filter((m) => m.superseded_by === null).map((m) => m.content)).toEqual([
    "An engineer in Pune, now into Bun.",
  ]);
  expect(models.find((m) => m.superseded_by !== null)?.content).toBe(
    "An engineer in Pune who likes brevity.",
  );
});

test("no secret or raw PII reaches the memories table or the run diff", async () => {
  const leaky = reply({
    facts: [
      proposal("Their key is sk-abcdefghijklmnopqrstuvwxyz123456."),
      proposal("Reach them at jane.doe@example.com."),
      proposal("Likes hiking."),
    ],
    lessons: [],
    userModel: null,
  });
  const { worker, addTurn, db, live } = await setup([leaky]);
  await addTurn(1, 0);
  await addTurn(2, 10);

  await worker.reflection!.trigger.sweep();
  await worker.runner.drain();

  const stored = live()
    .map((m) => m.content)
    .join("\n");
  expect(stored).not.toContain("sk-abcdefghijklmnopqrstuvwxyz123456");
  expect(stored).not.toContain("jane.doe@example.com");
  expect(stored).toContain("Likes hiking.");
  const runs = JSON.stringify(db.rows("reflection_runs"));
  expect(runs).not.toContain("hiking");
});

test("two Reflections of one user never run at once", async () => {
  const { worker, addTurn, db, live, clock } = await setup([FIRST, FIRST]);
  await addTurn(1, 0);
  await addTurn(2, 10);
  await worker.reflection!.trigger.sweep();
  const job = (await worker.queue.get(await reflectionJobId(USER, ["u1", "u2"])))!;
  const envelope = {
    userId: "system",
    sessionId: "job",
    traceId: "t",
    principal: "scheduler",
  } as const;
  const rival = createWorker({
    clock,
    ids: fakeIds(),
    db,
    exporter: new InMemorySpanExporter(),
    jobLeaseMs: 30_000,
    lockLeaseMs: 30_000,
    onError: () => {},
  });

  const held = await rival.lock.tryAcquire("reflection:local");
  const blocked = worker.reflection!.reflector.handle(job, envelope);

  expect(held).toBe(true);
  await expect(blocked).rejects.toThrow("another Reflection holds");
  expect(live()).toHaveLength(0);
  expect(db.rows("reflection_runs")).toHaveLength(0);
});
