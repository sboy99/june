import { expect, test } from "bun:test";

import type {
  Affect,
  Chunk,
  Envelope,
  Feedback,
  IAffectRepository,
  IMemoryWriter,
  IModelGateway,
  ITracer,
  ITraceSpan,
  JobRecord,
  Memory,
  MemoryOp,
  MemoryOpResult,
  Message,
  ModelRequest,
  ReflectionPayload,
} from "@june/core";
import { fakeClock, fakeIds, fakePrompts, REFLECTION_JOB } from "@june/core";

import { ReflectionAgent } from "./reflection-agent.ts";
import { ReflectionBusy, Reflector } from "./reflector";
import { FakeRuns } from "./test-fakes.ts";

const T0 = Date.parse("2026-01-01T00:00:00.000Z");
const at = (seconds: number): string => new Date(T0 + seconds * 1000).toISOString();

const message = (id: string, role: Message["role"], seconds: number): Message => ({
  id,
  sessionId: "s1",
  userId: "local",
  role,
  kind: "chat",
  content: `${role} ${id}`,
  redactions: [],
  partial: false,
  traceId: "t",
  createdAt: at(seconds),
});

const CHAT = [
  message("u1", "user", 0),
  message("a1", "assistant", 1),
  message("u2", "user", 2),
  message("a2", "assistant", 3),
];

const memory = (id: string, overrides: Partial<Memory> = {}): Memory => ({
  id,
  userId: "local",
  kind: "semantic",
  content: `content ${id}`,
  importance: 0.5,
  confidence: 0.8,
  provenance: { source: "user", turnId: null, traceId: "t" },
  supersededBy: null,
  createdAt: at(0),
  expiresAt: null,
  lastRecalledAt: null,
  ...overrides,
});

const PAYLOAD: ReflectionPayload = {
  userId: "local",
  turnIds: ["u1", "u2"],
  since: null,
  windowEnd: at(2),
  inputMemoryIds: ["m1"],
};

const job = (payload: ReflectionPayload = PAYLOAD, attempts = 1): JobRecord => ({
  id: "reflection.run:local:x",
  kind: REFLECTION_JOB,
  payload: JSON.stringify(payload),
  status: "running",
  attempts,
  maxAttempts: 5,
  runAt: 0,
  leaseUntil: null,
  lastError: null,
});

const ENVELOPE: Envelope = {
  userId: "system",
  sessionId: "job:x",
  traceId: "job-trace",
  principal: "scheduler",
};

const GOOD = JSON.stringify({
  facts: [{ content: "Lives in Pune.", importance: 0.7, supportingTurns: ["t1"] }],
  lessons: [{ content: "Prefers short answers.", importance: 0.6, supportingTurns: ["t1", "t2"] }],
  userModel: {
    content: "A Pune engineer who likes brevity.",
    importance: 0.8,
    supportingTurns: ["t2"],
  },
});

class ScriptedGateway implements IModelGateway {
  calls = 0;
  constructor(private replies: string[]) {}
  public async *stream(_request: ModelRequest): AsyncGenerator<Chunk> {
    this.calls += 1;
    yield { type: "delta", text: this.replies[Math.min(this.calls, this.replies.length) - 1]! };
    yield { type: "usage", model: "small", usage: { inputTokens: 1, outputTokens: 1 } };
  }
}

class FakeWriter implements IMemoryWriter {
  readonly applied: { ops: readonly MemoryOp[]; envelope: Envelope }[] = [];
  private n = 0;
  public async apply(
    ops: readonly MemoryOp[],
    envelope: Envelope,
  ): Promise<readonly MemoryOpResult[]> {
    this.applied.push({ ops, envelope });
    return ops.map((op) =>
      op.op === "forget"
        ? { status: "forgotten", memoryId: op.targetId }
        : {
            status: "written",
            memory: memory(`new${++this.n}`, {
              content: op.memory.content,
              provenance: op.memory.provenance,
            }),
          },
    );
  }
}

class FakeLock {
  held = new Set<string>();
  public async tryAcquire(name: string) {
    if (this.held.has(name)) return false;
    this.held.add(name);
    return true;
  }
  public async release(name: string) {
    this.held.delete(name);
  }
}

const tracer: ITracer = {
  startSpan: (): ITraceSpan => ({ setAttribute() {}, setError() {}, end() {} }),
};

class FakeAffect implements Pick<IAffectRepository, "moveRapport"> {
  moves: { step: number; cycleKey: string }[] = [];
  private lastKey: string | null = null;
  constructor(public row: Affect | null = null) {}
  public async moveRapport(userId: string, step: number, cycleKey: string, at: string) {
    if (cycleKey === this.lastKey) return false;
    this.lastKey = cycleKey;
    this.moves = [...this.moves, { step, cycleKey }];
    const base = this.row ?? {
      userId,
      rapport: 0.5,
      trust: 0.5,
      mood: 0,
      moodAt: at,
      causeTurnIds: [],
      updatedAt: at,
    };
    this.row = { ...base, rapport: Math.min(1, Math.max(0, base.rapport + step)), updatedAt: at };
    return true;
  }
}

const RAPPORT_DELTA = 0.1;

function setup(
  replies: string[],
  options: { memories?: Memory[]; feedback?: Feedback[]; affect?: FakeAffect } = {},
) {
  const gateway = new ScriptedGateway(replies);
  const writer = new FakeWriter();
  const runs = new FakeRuns();
  const lock = new FakeLock();
  const memories = options.memories ?? [memory("m1")];
  const reflector = new Reflector({
    agent: new ReflectionAgent(gateway, fakePrompts()),
    messages: {
      listChatSince: async (_u, since, limit) =>
        CHAT.filter((m) => since === null || m.createdAt > since).slice(0, limit),
      listUserIds: async () => ["local"],
    },
    feedback: { listSince: async () => options.feedback ?? [] },
    memory: {
      findById: async (_u, id) => memories.find((m) => m.id === id) ?? null,
      listOpsByTrace: async () => [],
    },
    writer,
    runs,
    lock,
    tracer,
    ...(options.affect ? { rapport: { affect: options.affect, delta: RAPPORT_DELTA } } : {}),
    clock: fakeClock(T0 + 10_000),
    ids: fakeIds(
      (() => {
        let n = 0;
        return () => `run${++n}`;
      })(),
    ),
  });
  return { reflector, gateway, writer, runs, lock };
}

test("writes a fact, a Lesson and a user model with Reflection provenance and records the diff as ids", async () => {
  const { reflector, writer, runs } = setup([GOOD]);

  await reflector.handle(job(), ENVELOPE);

  const [{ ops, envelope }] = writer.applied as [{ ops: readonly MemoryOp[]; envelope: Envelope }];
  expect(envelope.userId).toBe("local");
  expect(
    ops.map((o) => (o.op === "forget" ? "forget" : o.memory.provenance.reflectionTag)),
  ).toEqual(["fact", "lesson", "user_model"]);
  const lesson = ops[1] as Extract<MemoryOp, { op: "add" }>;
  expect(lesson.memory.provenance).toMatchObject({
    source: "reflection",
    reflectionRunId: "run1",
    supportingTurnIds: ["u1", "u2"],
    turnId: null,
  });
  const [run] = await runs.listByUser("local");
  expect(run).toMatchObject({
    id: "run1",
    status: "done",
    error: null,
    startedAt: PAYLOAD.windowEnd,
  });
  expect(run?.diff).toEqual({ added: ["new1", "new2", "new3"], superseded: [], forgotten: [] });
});

test("running the same job twice gives the same result and writes nothing the second time", async () => {
  const { reflector, writer, runs, gateway } = setup([GOOD]);

  const diff = await reflector.handle(job(), ENVELOPE);
  const first = await runs.listByUser("local");
  const rerun = await reflector.handle(job(), ENVELOPE);

  expect(diff.added).not.toHaveLength(0);
  expect(rerun).toEqual(diff);
  expect(await runs.listByUser("local")).toEqual(first);
  expect(writer.applied).toHaveLength(1);
  expect(gateway.calls).toBe(1);
});

test("the user model supersedes the previous one", async () => {
  const previous = memory("m1", {
    provenance: {
      source: "reflection",
      turnId: null,
      traceId: "k",
      reflectionRunId: "old",
      supportingTurnIds: ["x"],
      reflectionTag: "user_model",
    },
  });
  const { reflector, writer, runs } = setup([GOOD], { memories: [previous] });

  await reflector.handle(job(), ENVELOPE);

  const ops = writer.applied[0]!.ops;
  expect(ops.find((o) => o.op === "supersede")).toMatchObject({ op: "supersede", targetId: "m1" });
  expect((await runs.listByUser("local"))[0]?.diff?.superseded).toEqual(["m1"]);
});

test("a second Reflection for the same user never runs while the first holds the lock", async () => {
  const { reflector, lock, writer, gateway } = setup([GOOD]);
  await lock.tryAcquire("reflection:local");

  await expect(reflector.handle(job(), ENVELOPE)).rejects.toBeInstanceOf(ReflectionBusy);

  expect(gateway.calls).toBe(0);
  expect(writer.applied).toHaveLength(0);
});

test("the lock is released after a run, so the next one can start", async () => {
  const { reflector, lock } = setup([GOOD]);

  await reflector.handle(job(), ENVELOPE);

  expect(lock.held.size).toBe(0);
});

test("invalid model output fails the run and writes nothing; a retry then completes it", async () => {
  const { reflector, writer, runs, lock } = setup(["not json", GOOD]);

  await expect(reflector.handle(job(PAYLOAD, 1), ENVELOPE)).rejects.toThrow(
    "Reflection output invalid",
  );
  expect(writer.applied).toHaveLength(0);
  expect((await runs.listByUser("local")).map((r) => r.status)).toEqual(["failed"]);
  expect(lock.held.size).toBe(0);

  await reflector.handle(job(PAYLOAD, 2), ENVELOPE);

  expect((await runs.listByUser("local")).map((r) => r.status).sort()).toEqual(["done", "failed"]);
  expect(writer.applied).toHaveLength(1);
});

const feedback = (turnId: string, kind: Feedback["kind"]): Feedback => ({
  id: `f-${turnId}-${kind}`,
  userId: "local",
  turnId,
  kind,
  createdAt: at(4),
});
const wrongCity = memory("m1", { content: "Lives in Delhi." });
const CORRECTION = (target: string) =>
  JSON.stringify({
    corrections: [{ target, content: "Lives in Pune.", importance: 0.7, supportingTurns: ["t1"] }],
  });

test("a Correction supersedes the conflicting fact within one cycle", async () => {
  const { reflector, writer, runs } = setup([CORRECTION("m1")], {
    memories: [wrongCity],
    feedback: [feedback("u1", "correction")],
  });

  await reflector.handle(job(), ENVELOPE);

  expect(writer.applied[0]!.ops).toHaveLength(1);
  const op = writer.applied[0]!.ops[0] as Extract<MemoryOp, { op: "supersede" }>;
  expect(op).toMatchObject({ op: "supersede", targetId: "m1" });
  expect(op.memory).toMatchObject({
    kind: "semantic",
    content: "Lives in Pune.",
    provenance: { source: "reflection", supportingTurnIds: ["u1"], reflectionTag: "fact" },
  });
  expect((await runs.listByUser("local"))[0]?.diff).toEqual({
    added: ["new1"],
    superseded: ["m1"],
    forgotten: [],
  });
});

test("a Correction matching no Memory writes nothing", async () => {
  const { reflector, writer, runs } = setup([CORRECTION("m9")], {
    memories: [wrongCity],
    feedback: [feedback("u1", "correction")],
  });

  await reflector.handle(job(), ENVELOPE);

  expect(writer.applied).toHaveLength(0);
  expect((await runs.listByUser("local"))[0]?.diff).toEqual({
    added: [],
    superseded: [],
    forgotten: [],
  });
});

test("a supersede proposal without a Correction in the Window writes nothing", async () => {
  const { reflector, writer } = setup([CORRECTION("m1")], {
    memories: [wrongCity],
    feedback: [feedback("u1", "thumbs_up")],
  });

  await reflector.handle(job(), ENVELOPE);

  expect(writer.applied).toHaveLength(0);
});

test("rapport rises once per cycle, creating Affect when there is none", async () => {
  const affect = new FakeAffect();
  const { reflector } = setup([GOOD], { affect, feedback: [feedback("u1", "thumbs_up")] });

  await reflector.handle(job(), ENVELOPE);
  await reflector.handle(job(), ENVELOPE);

  expect(affect.moves).toHaveLength(1);
  expect(affect.row).toMatchObject({ userId: "local", rapport: 0.6, trust: 0.5, mood: 0 });
});

test("rapport does not move when the Window held no Feedback", async () => {
  const affect = new FakeAffect();
  const { reflector } = setup([GOOD], { affect });

  await reflector.handle(job(), ENVELOPE);

  expect(affect.moves).toEqual([]);
  expect(affect.row).toBeNull();
});

test("a retry after a failure past the rapport move does not move rapport again", async () => {
  const affect = new FakeAffect();
  const { reflector, runs } = setup([GOOD, GOOD], {
    affect,
    feedback: [feedback("u1", "thumbs_up")],
  });
  const finish = runs.finish.bind(runs);
  let failNext = true;
  runs.finish = async (...args) => {
    if (failNext && args[2].status === "done") {
      failNext = false;
      throw new Error("disk full");
    }
    return finish(...args);
  };

  await expect(reflector.handle(job(PAYLOAD, 1), ENVELOPE)).rejects.toThrow("disk full");
  await reflector.handle(job(PAYLOAD, 2), ENVELOPE);

  expect(affect.moves).toHaveLength(1);
  expect(affect.row?.rapport).toBeCloseTo(0.6);
});

test("rapport falls when the Window held more negative Feedback than thumbs up, and keeps mood and trust", async () => {
  const row: Affect = {
    userId: "local",
    rapport: 0.5,
    trust: 0.4,
    mood: -0.3,
    moodAt: at(0),
    causeTurnIds: ["u1"],
    updatedAt: at(0),
  };
  const affect = new FakeAffect(row);
  const { reflector } = setup(["{}"], {
    affect,
    feedback: [feedback("u1", "re_ask"), feedback("u2", "abandon")],
  });

  await reflector.handle(job(), ENVELOPE);

  expect(affect.row).toMatchObject({
    rapport: 0.4,
    trust: 0.4,
    mood: -0.3,
    moodAt: at(0),
    causeTurnIds: ["u1"],
  });
});

test("rapport never leaves 0..1", async () => {
  const affect = new FakeAffect({
    userId: "local",
    rapport: 0.98,
    trust: 0.5,
    mood: 0,
    moodAt: at(0),
    causeTurnIds: [],
    updatedAt: at(0),
  });
  const { reflector } = setup(["{}"], { affect, feedback: [feedback("u1", "thumbs_up")] });

  await reflector.handle(job(), ENVELOPE);

  expect(affect.row?.rapport).toBe(1);
});
