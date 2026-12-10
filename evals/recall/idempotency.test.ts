import { afterEach, beforeEach, expect, test } from "bun:test";

import { fakeClock } from "@june/core";
import { FakeModelGateway } from "@june/gateway";
import { JuneDb, SqliteMessageRepository } from "@june/store";

import { createEvalApp } from "../support/eval-app.ts";
import { chatTurn, createExtractionWorker, extractorReply } from "../support/extraction.ts";
import { populatedTables, rowsWithoutUserId } from "../support/memory-scan.ts";

const USER_ID = "rememberer";
const CHAT_REPLY = [
  { type: "delta", text: "Noted." },
  { type: "usage", model: "fake", usage: { inputTokens: 1, outputTokens: 1 } },
] as const;
const ADD_FACT = {
  op: "add",
  kind: "semantic",
  content: "The user lives in Berlin",
  importance: 0.8,
};
const ADD_EPISODE = {
  op: "add",
  kind: "episodic",
  content: "The user said they moved to Berlin",
  importance: 0.3,
};

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

async function finishedTurn() {
  const app = await createEvalApp({
    db,
    userId: USER_ID,
    gateway: FakeModelGateway.steps([CHAT_REPLY]),
  });
  return chatTurn(app, "I moved to Berlin last week");
}

test("chat works with the worker stopped, and Extraction catches up when it starts", async () => {
  const turn = await finishedTurn();

  expect(db.rows("jobs").map((j) => [j.id, j.status])).toEqual([
    [`memory.extract:${turn.turnId}`, "pending"],
    [`feedback.classify:${turn.turnId}`, "pending"],
  ]);
  expect(db.rows("memories")).toHaveLength(0);

  const extractor = FakeModelGateway.steps([extractorReply(ADD_FACT, ADD_EPISODE)]);
  const worker = createExtractionWorker({ db, gateway: extractor });
  await worker.runner.drain();

  expect(db.rows("memories").map((m) => [m.user_id, m.kind, m.content])).toEqual([
    [USER_ID, "semantic", "The user lives in Berlin"],
    [USER_ID, "episodic", "The user said they moved to Berlin"],
  ]);
  expect(db.rows("jobs").find((j) => j.kind === "memory.extract")).toMatchObject({
    status: "done",
  });
  expect(db.rows("memory_ops").map((o) => o.trace_id)).toEqual([turn.traceId, turn.traceId]);
});

test("running the same memory.extract job twice writes one set of Memories", async () => {
  await finishedTurn();
  const extractor = FakeModelGateway.steps([extractorReply(ADD_FACT), extractorReply(ADD_FACT)]);
  const worker = createExtractionWorker({ db, gateway: extractor });
  await worker.runner.drain();
  db.run(
    "UPDATE jobs SET status = 'pending', attempts = 0, run_at = 0, lease_until = NULL WHERE kind = 'memory.extract'",
  );

  await worker.runner.drain();

  expect(db.rows("memories")).toHaveLength(1);
  expect(db.rows("memory_ops")).toHaveLength(1);
  expect(extractor.calls).toHaveLength(2);
});

const retryJob = (): void =>
  db.run(
    "UPDATE jobs SET status = 'pending', attempts = 0, run_at = 0, lease_until = NULL WHERE kind = 'memory.extract'",
  );

test("a crash after the first of two operations: the retry applies the second and duplicates nothing", async () => {
  await finishedTurn();
  const reply = extractorReply(ADD_FACT, ADD_EPISODE);
  const worker = createExtractionWorker({ db, gateway: FakeModelGateway.steps([reply, reply]) });
  db.exec(
    "CREATE TRIGGER crash_on_second BEFORE INSERT ON memories WHEN (SELECT count(*) FROM memories) >= 1 BEGIN SELECT RAISE(ABORT, 'crash'); END",
  );
  await worker.runner.drain();
  expect(db.rows("memories")).toHaveLength(1);
  expect(db.rows("memory_ops")).toHaveLength(1);
  db.exec("DROP TRIGGER crash_on_second");
  retryJob();

  await worker.runner.drain();

  expect(db.rows("memories").map((m) => m.content)).toEqual([
    ADD_FACT.content,
    ADD_EPISODE.content,
  ]);
  expect(db.rows("memory_ops")).toHaveLength(2);
  expect(db.rows("jobs").find((j) => j.kind === "memory.extract")).toMatchObject({
    status: "done",
  });
});

test("a crash while recording the op leaves no Memory behind, so the retry writes it exactly once", async () => {
  await finishedTurn();
  const worker = createExtractionWorker({
    db,
    gateway: FakeModelGateway.steps([extractorReply(ADD_FACT), extractorReply(ADD_FACT)]),
  });
  db.exec(
    "CREATE TRIGGER crash_on_op BEFORE INSERT ON memory_ops BEGIN SELECT RAISE(ABORT, 'crash'); END",
  );
  await worker.runner.drain();
  expect(db.rows("memories")).toHaveLength(0);
  expect(db.rows("memory_fts")).toHaveLength(0);
  db.exec("DROP TRIGGER crash_on_op");
  retryJob();

  await worker.runner.drain();

  expect(db.rows("memories")).toHaveLength(1);
  expect(db.rows("memory_ops")).toHaveLength(1);
});

test("storing the same Turn's reply again never queues a second job, even after the first finished", async () => {
  const turn = await finishedTurn();
  const extractor = FakeModelGateway.steps([extractorReply(ADD_FACT)]);
  const worker = createExtractionWorker({ db, gateway: extractor });
  await worker.runner.drain();
  const [job] = db.rows("jobs").filter((j) => j.kind === "memory.extract");
  const messages = new SqliteMessageRepository(db);

  await messages.insert(
    {
      id: "second-reply",
      sessionId: turn.sessionId,
      userId: USER_ID,
      role: "assistant",
      kind: "chat",
      content: "Noted.",
      redactions: [],
      partial: false,
      traceId: turn.traceId,
      createdAt: new Date().toISOString(),
    },
    {
      id: `memory.extract:${turn.turnId}`,
      kind: "memory.extract",
      payload: String(job!.payload),
      maxAttempts: 3,
      runAt: Date.now(),
      now: Date.now(),
    },
  );
  await worker.runner.drain();

  expect(db.rows("jobs").filter((j) => j.kind === "memory.extract")).toHaveLength(1);
  expect(db.rows("jobs").find((j) => j.kind === "memory.extract")).toMatchObject({
    status: "done",
  });
  expect(extractor.calls).toHaveLength(1);
  expect(db.rows("memories")).toHaveLength(1);
});

test("Rule 1: every Memory, op, audit and job-written row of an extracted Turn has a user_id", async () => {
  await finishedTurn();
  await createExtractionWorker({
    db,
    gateway: FakeModelGateway.steps([extractorReply(ADD_FACT, ADD_EPISODE)]),
  }).runner.drain();

  expect(populatedTables(db, ["memories", "memory_ops", "audit_log"])).toEqual([
    "memories",
    "memory_ops",
    "audit_log",
  ]);
  expect(rowsWithoutUserId(db)).toEqual([]);
});

test("invalid model output fails the job, is retried, and after 3 attempts nothing is written", async () => {
  await finishedTurn();
  const clock = fakeClock(Date.now());
  const bad = [
    { type: "delta", text: "I will remember that!" },
    { type: "usage", model: "m", usage: { inputTokens: 1, outputTokens: 1 } },
  ] as const;
  const extractor = FakeModelGateway.steps([bad, bad, bad]);
  const worker = createExtractionWorker({ db, gateway: extractor, clock });

  for (let attempt = 0; attempt < 3; attempt++) {
    await worker.runner.drain();
    clock.advance(60_000);
  }

  expect(extractor.calls).toHaveLength(3);
  expect(db.rows("jobs").find((j) => j.kind === "memory.extract")).toMatchObject({
    status: "failed",
    attempts: 3,
  });
  expect(db.rows("memories")).toHaveLength(0);
  expect(db.rows("memory_ops")).toHaveLength(0);
});

test("a ref outside the candidate set is rejected and nothing is written", async () => {
  await finishedTurn();
  const extractor = FakeModelGateway.steps([extractorReply({ op: "forget", ref: "m1" })]);
  const worker = createExtractionWorker({ db, gateway: extractor });

  await worker.runner.drain();

  expect(db.rows("jobs").find((j) => j.kind === "memory.extract")).toMatchObject({
    status: "pending",
    attempts: 1,
  });
  expect(db.rows("memory_ops")).toHaveLength(0);
});

test("the job span has model, recall and apply children", async () => {
  await finishedTurn();
  const worker = createExtractionWorker({
    db,
    gateway: FakeModelGateway.steps([extractorReply(ADD_FACT)]),
  });

  await worker.runner.drain();

  const job = worker.exporter.spans.find((s) => s.name === "job.memory.extract")!;
  const children = worker.exporter.spans
    .filter((s) => s.parentSpanId === job.spanId)
    .map((s) => s.name);
  expect(children).toEqual(
    expect.arrayContaining(["extract.recall", "extract.model", "extract.apply"]),
  );
  expect(worker.exporter.spans.find((s) => s.name === "extract.model")!.attributes).toMatchObject({
    "extract.model": "small-fake",
  });
});
