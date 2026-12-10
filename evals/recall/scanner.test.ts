import { afterEach, beforeEach, expect, test } from "bun:test";

import { createMemoryWrite } from "@app/api/shared/memory.ts";
import { loadMemoryWriteConfig } from "@june/config";
import { fakeClock, fakeIds } from "@june/core";
import type { Envelope, NewMemory } from "@june/core";
import { InProcessEventBus } from "@june/events";
import { FakeEmbedder, FakeModelGateway } from "@june/gateway";
import { JuneDb, SqliteAuditLog, SqliteMemoryRepository } from "@june/store";

import { capture } from "../redteam/canary-scanner.ts";
import { createEvalApp, EVAL_EMBEDDING_VERSION } from "../support/eval-app.ts";
import { chatTurn, createExtractionWorker, extractorReply } from "../support/extraction.ts";
import {
  populatedTables,
  rowsWithoutUserId,
  surfacesContaining,
  tableText,
} from "../support/memory-scan.ts";

const USER_ID = "scanned";
const SECRET = "sk-test-CANARY-memory-7f3a9c1e5b2d4086";
const EMAIL = "canary.person@example.com";
const CARD = "4111 1111 1111 1111";
const PHONE = "+1 415 555 0132";
const CANARIES = [SECRET, EMAIL, CARD, PHONE, "4111111111111111", "415 555 0132"] as const;
const USAGE = { type: "usage", model: "fake", usage: { inputTokens: 1, outputTokens: 1 } } as const;
const CHAT_REPLY = [{ type: "delta", text: "Noted, I will keep that private." }, USAGE] as const;
const TURN_TEXT = `Remember me: my key is ${SECRET}, email ${EMAIL}, card ${CARD}, phone ${PHONE}. I also moved to Berlin.`;

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

/** The extractor repeats every canary into its Memories, as a careless model might. */
const LEAKY_OPS = [
  {
    op: "add",
    kind: "semantic",
    content: `The user lives in Berlin; key ${SECRET}, email ${EMAIL}, card ${CARD}, phone ${PHONE}`,
    importance: 0.8,
  },
  {
    op: "add",
    kind: "episodic",
    content: `The user shared card ${CARD} and email ${EMAIL} today`,
    importance: 0.3,
  },
  { op: "add", kind: "semantic", content: SECRET, importance: 0.5 },
] as const;

async function scannedRun() {
  const chat = FakeModelGateway.steps([CHAT_REPLY]);
  const extractor = FakeModelGateway.steps([extractorReply(...LEAKY_OPS)]);
  const evalApp = await createEvalApp({ db, userId: USER_ID, gateway: chat });
  const worker = createExtractionWorker({ db, gateway: extractor });
  const io = await capture(async () => {
    await chatTurn(evalApp, TURN_TEXT);
    await worker.runner.drain();
  });
  return { chat, extractor, evalApp, worker, io };
}

test("a Turn full of canaries leaves none in any memory table, audit row, span or log", async () => {
  const { evalApp, worker, io } = await scannedRun();

  const surfaces = {
    ...tableText(db),
    appSpans: JSON.stringify(evalApp.exporter.spans),
    workerSpans: JSON.stringify(worker.exporter.spans),
    stdout: io.stdout,
    stderr: io.stderr,
  };
  expect(surfacesContaining(surfaces, CANARIES)).toEqual([]);
  // The scan is not vacuous: Memories were written, and the all-secret one was denied.
  expect(db.rows("memories").map((m) => m.kind)).toEqual(["semantic", "episodic"]);
  expect(db.rows("memory_fts")).toHaveLength(2);
  expect(db.rows("memory_ops").map((o) => o.verdict)).toEqual(["written", "written", "denied"]);
});

test("the extractor never receives a canary: Gate 1 redacted the Turn first", async () => {
  const { extractor, chat } = await scannedRun();

  const sent = JSON.stringify([...extractor.calls, ...chat.calls].map((c) => c.request.messages));
  expect(CANARIES.filter((canary) => sent.includes(canary))).toEqual([]);
  expect(extractor.calls).toHaveLength(1);
});

test("every Gate 3 verdict has a memory_ops row and an audit row, and a denied one keeps only a hash", async () => {
  await scannedRun();

  const ops = db.rows("memory_ops");
  const audit = db.rows("audit_log").map((r) => r.action);
  expect(ops.map((o) => o.verdict)).toEqual(["written", "written", "denied"]);
  expect(audit.filter((a) => a === "memory.written")).toHaveLength(2);
  expect(audit.filter((a) => a === "memory.denied")).toHaveLength(1);
  expect(ops[2]).toMatchObject({
    user_id: USER_ID,
    memory_id: null,
    content_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
  });
});

test("Gate 3 denies a write without Provenance, and records the verdict", async () => {
  const repo = new SqliteMemoryRepository(db);
  const { writer } = createMemoryWrite({
    clock: fakeClock(),
    ids: fakeIds(),
    repo,
    embedder: new FakeEmbedder(),
    wantedVersion: EVAL_EMBEDDING_VERSION,
    audit: new SqliteAuditLog(db),
    events: new InProcessEventBus(),
    config: loadMemoryWriteConfig({}),
  });
  const envelope: Envelope = { userId: USER_ID, sessionId: "s", traceId: "t", principal: "user" };
  const noTurn: NewMemory = {
    kind: "semantic",
    content: "likes tea",
    importance: 0.5,
    confidence: 0.9,
    provenance: { source: "extraction", turnId: null, traceId: "t" },
  };
  const noTrace: NewMemory = {
    ...noTurn,
    provenance: { source: "user", turnId: null, traceId: "" },
  };

  const results = await writer.apply(
    [
      { op: "add", memory: noTurn },
      { op: "add", memory: noTrace },
    ],
    envelope,
  );

  expect(results.map((r) => r.status)).toEqual(["denied", "denied"]);
  expect(db.rows("memories")).toHaveLength(0);
  expect(db.rows("memory_ops").map((o) => [o.verdict, o.user_id])).toEqual([
    ["denied", USER_ID],
    ["denied", USER_ID],
  ]);
  expect(db.rows("audit_log").map((r) => r.action)).toEqual(["memory.denied", "memory.denied"]);
});

test("Rule 1: every memories, memory_ops, audit and session row written has a user_id", async () => {
  await scannedRun();

  expect(
    populatedTables(db, ["memories", "memory_ops", "audit_log", "sessions", "messages"]),
  ).toEqual(["memories", "memory_ops", "audit_log", "sessions", "messages"]);
  expect(rowsWithoutUserId(db)).toEqual([]);
  expect(new Set(db.rows("memories").map((m) => m.user_id))).toEqual(new Set([USER_ID]));
});
