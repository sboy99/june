import { expect, test } from "bun:test";

import { fakeClock, REFLECTION_JOB } from "@june/core";
import type { JobRecord, Memory, Message, ReflectionPayload } from "@june/core";

import { ReflectionTrigger } from "./reflection-trigger.ts";
import { FakeRuns } from "./test-fakes.ts";

const T0 = Date.parse("2026-01-01T00:00:00.000Z");
const at = (seconds: number): string => new Date(T0 + seconds * 1000).toISOString();

const message = (
  id: string,
  role: Message["role"],
  seconds: number,
  userId = "local",
): Message => ({
  id,
  sessionId: `s-${userId}`,
  userId,
  role,
  kind: "chat",
  content: `${role} ${id}`,
  redactions: [],
  partial: false,
  traceId: "t",
  createdAt: at(seconds),
});

/** `n` finished Turns `u1..un`, one second apart, each with a reply. */
const turns = (n: number, userId = "local"): Message[] =>
  Array.from({ length: n }, (_, i) => [
    message(`u${i + 1}`, "user", i * 2, userId),
    message(`a${i + 1}`, "assistant", i * 2 + 1, userId),
  ]).flat();

class FakeLog {
  constructor(public all: Message[]) {}
  public async listChatSince(userId: string, since: string | null, limit: number) {
    return this.all
      .filter((m) => m.userId === userId && (since === null || m.createdAt > since))
      .slice(0, limit);
  }
  public async listUserIds() {
    return [...new Set(this.all.map((m) => m.userId))];
  }
}

class FakeJobs {
  readonly jobs = new Map<string, { kind: string; payload: ReflectionPayload }>();
  public async get(id: string): Promise<JobRecord | null> {
    return this.jobs.has(id) ? ({ id } as JobRecord) : null;
  }
  public async enqueue(kind: string, options: { id?: string; payload?: unknown } = {}) {
    this.jobs.set(options.id!, { kind, payload: options.payload as ReflectionPayload });
    return {} as JobRecord;
  }
}

const liveMemory = (id: string): Memory => ({
  id,
  userId: "local",
  kind: "semantic",
  content: "x",
  importance: 0.5,
  confidence: 0.8,
  provenance: { source: "user", turnId: null, traceId: "t" },
  supersededBy: null,
  createdAt: at(0),
  expiresAt: null,
  lastRecalledAt: null,
});

function setup(all: Message[], nowSeconds: number) {
  const log = new FakeLog(all);
  const jobs = new FakeJobs();
  const runs = new FakeRuns();
  const clock = fakeClock(T0 + nowSeconds * 1000);
  const trigger = new ReflectionTrigger({
    messages: log,
    memory: { listLive: async () => [liveMemory("m1"), liveMemory("m2")] },
    runs,
    jobs,
    config: { windowTurns: 3, idleMs: 600_000 },
    clock,
  });
  return { log, jobs, runs, clock, trigger };
}

test("enqueues a Reflection over the first N Turns, with the input Memory ids fixed", async () => {
  const { trigger, jobs } = setup(turns(5), 100);

  const outcome = await trigger.check("local");

  expect(outcome).toBe("enqueued");
  const [job] = [...jobs.jobs.values()];
  expect(job?.kind).toBe(REFLECTION_JOB);
  expect(job?.payload).toEqual({
    userId: "local",
    turnIds: ["u1", "u2", "u3"],
    since: null,
    windowEnd: at(4),
    inputMemoryIds: ["m1", "m2"],
  });
});

test("checking again for the same Window enqueues nothing new", async () => {
  const { trigger, jobs } = setup(turns(5), 100);

  await trigger.check("local");
  const second = await trigger.check("local");

  expect(second).toBe("queued");
  expect(jobs.jobs.size).toBe(1);
});

test("waits while fewer than N Turns are new and the user has not been idle", async () => {
  const { trigger, jobs } = setup(turns(2), 60);

  expect(await trigger.check("local")).toBe("waiting");
  expect(jobs.jobs.size).toBe(0);
});

test("enqueues a short Window once the user has been idle long enough", async () => {
  const { trigger, jobs } = setup(turns(2), 3 + 600);

  expect(await trigger.check("local")).toBe("enqueued");
  expect([...jobs.jobs.values()][0]?.payload.turnIds).toEqual(["u1", "u2"]);
});

test("a Turn without a reply is not finished and does not count", async () => {
  const { trigger } = setup([...turns(1), message("u2", "user", 10)], 10_000);

  expect(await trigger.check("local")).toBe("enqueued");
  const none = setup([message("u1", "user", 0)], 10_000);
  expect(await none.trigger.check("local")).toBe("waiting");
});

test("the next Window starts after the last completed Reflection's Window", async () => {
  const { trigger, jobs, runs } = setup(turns(6), 100);
  await runs.start({
    id: "r1",
    userId: "local",
    key: "k",
    status: "running",
    diff: null,
    error: null,
    startedAt: at(4),
    finishedAt: null,
  });
  await runs.finish("local", "r1", {
    status: "done",
    diff: { added: [], superseded: [], forgotten: [] },
    error: null,
    finishedAt: at(5),
  });

  await trigger.check("local");

  expect([...jobs.jobs.values()][0]?.payload.turnIds).toEqual(["u4", "u5", "u6"]);
});

test("a sweep checks every user and counts the Reflections it enqueued", async () => {
  const { trigger, log, jobs } = setup([...turns(3), ...turns(1, "other")], 60);
  log.all = [...log.all];

  const enqueued = await trigger.sweep();

  expect(enqueued).toBe(1);
  expect([...jobs.jobs.values()].map((j) => j.payload.userId)).toEqual(["local"]);
});
