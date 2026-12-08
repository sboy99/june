import { afterEach, beforeEach, expect, test } from "bun:test";
import { FakeModelGateway } from "@june/gateway";
import { JuneDb } from "@june/store";
import { createEvalApp } from "../support/eval-app.ts";
import { chatTurn, createExtractionWorker, extractorReply } from "../support/extraction.ts";

const USER_ID = "rememberer";
const CHAT_REPLY = [{ type: "delta", text: "Noted." }, { type: "usage", model: "fake", usage: { inputTokens: 1, outputTokens: 1 } }] as const;
const ADD_FACT = { op: "add", kind: "semantic", content: "The user lives in Berlin", importance: 0.8 };
const ADD_EPISODE = { op: "add", kind: "episodic", content: "The user said they moved to Berlin", importance: 0.3 };

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

async function finishedTurn() {
  const app = await createEvalApp({ db, userId: USER_ID, gateway: FakeModelGateway.steps([CHAT_REPLY]) });
  return chatTurn(app, "I moved to Berlin last week");
}

test("chat works with the worker stopped, and Extraction catches up when it starts", async () => {
  const turn = await finishedTurn();

  expect(db.rows("jobs").map((j) => [j.id, j.status])).toEqual([[`memory.extract:${turn.turnId}`, "pending"]]);
  expect(db.rows("memories")).toHaveLength(0);

  const extractor = FakeModelGateway.steps([extractorReply(ADD_FACT, ADD_EPISODE)]);
  const worker = createExtractionWorker({ db, gateway: extractor });
  await worker.runner.drain();

  expect(db.rows("memories").map((m) => [m.user_id, m.kind, m.content])).toEqual([
    [USER_ID, "semantic", "The user lives in Berlin"],
    [USER_ID, "episodic", "The user said they moved to Berlin"],
  ]);
  expect(db.rows("jobs").find((j) => j.kind === "memory.extract")).toMatchObject({ status: "done" });
  expect(db.rows("memory_ops").map((o) => o.trace_id)).toEqual([turn.traceId, turn.traceId]);
});

test("running the same memory.extract job twice writes one set of Memories", async () => {
  await finishedTurn();
  const extractor = FakeModelGateway.steps([extractorReply(ADD_FACT), extractorReply(ADD_FACT)]);
  const worker = createExtractionWorker({ db, gateway: extractor });
  await worker.runner.drain();
  db.run("UPDATE jobs SET status = 'pending', attempts = 0 WHERE kind = 'memory.extract'");

  await worker.runner.drain();

  expect(db.rows("memories")).toHaveLength(1);
  expect(db.rows("memory_ops")).toHaveLength(1);
  expect(extractor.calls).toHaveLength(1);
});

test("a Turn never produces a second job", async () => {
  const turn = await finishedTurn();
  const duplicate = db.rows("jobs").length;

  db.run("INSERT OR IGNORE INTO jobs (id, kind, run_at, created_at, updated_at) VALUES (?, 'memory.extract', 0, 0, 0)", `memory.extract:${turn.turnId}`);

  expect(db.rows("jobs")).toHaveLength(duplicate);
});

test("invalid model output fails the job, is retried, and after 3 attempts nothing is written", async () => {
  await finishedTurn();
  const clock = { now: Date.now() };
  const bad = [{ type: "delta", text: "I will remember that!" }, { type: "usage", model: "m", usage: { inputTokens: 1, outputTokens: 1 } }] as const;
  const extractor = FakeModelGateway.steps([bad, bad, bad]);
  const worker = createExtractionWorker({ db, gateway: extractor, clock: () => clock.now });

  for (let attempt = 0; attempt < 3; attempt++) {
    await worker.runner.drain();
    clock.now += 60_000;
  }

  expect(extractor.calls).toHaveLength(3);
  expect(db.rows("jobs").find((j) => j.kind === "memory.extract")).toMatchObject({ status: "failed", attempts: 3 });
  expect(db.rows("memories")).toHaveLength(0);
  expect(db.rows("memory_ops")).toHaveLength(0);
});

test("a ref outside the candidate set is rejected and nothing is written", async () => {
  await finishedTurn();
  const extractor = FakeModelGateway.steps([extractorReply({ op: "forget", ref: "m1" })]);
  const worker = createExtractionWorker({ db, gateway: extractor });

  await worker.runner.drain();

  expect(db.rows("jobs").find((j) => j.kind === "memory.extract")).toMatchObject({ status: "pending", attempts: 1 });
  expect(db.rows("memory_ops")).toHaveLength(0);
});

test("the job span has model, recall and apply children", async () => {
  await finishedTurn();
  const worker = createExtractionWorker({ db, gateway: FakeModelGateway.steps([extractorReply(ADD_FACT)]) });

  await worker.runner.drain();

  const job = worker.exporter.spans.find((s) => s.name === "job.memory.extract")!;
  const children = worker.exporter.spans.filter((s) => s.parentSpanId === job.spanId).map((s) => s.name);
  expect(children).toEqual(expect.arrayContaining(["extract.recall", "extract.model", "extract.apply"]));
  expect(worker.exporter.spans.find((s) => s.name === "extract.model")!.attributes).toMatchObject({ "extract.model": "small-fake" });
});
