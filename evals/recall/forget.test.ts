import { afterEach, beforeEach, expect, test } from "bun:test";

import { DAY_MS } from "@june/core";
import type { Memory } from "@june/core";
import { FakeEmbedder, FakeModelGateway } from "@june/gateway";
import { JuneDb } from "@june/store";

import { createEvalApp, EVAL_EMBEDDING_VERSION } from "../support/eval-app.ts";
import { chatTurn, createExtractionWorker, extractorReply } from "../support/extraction.ts";
import {
  MEMORY_TEXT_TABLES,
  rowsWithoutUserId,
  surfacesContaining,
  tableText,
} from "../support/memory-scan.ts";

const USER_ID = "forgetter";
const OTHER_ID = "bystander";
const FACT = "The user keeps a pet axolotl named Quillon";
const QUERY = "what is my pet axolotl called?";
const USAGE = { type: "usage", model: "fake", usage: { inputTokens: 1, outputTokens: 1 } } as const;
const REPLY = [{ type: "delta", text: "ok" }, USAGE] as const;

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

const vectorTables = (): string[] =>
  db
    .all<{ name: string }>("SELECT name FROM sqlite_master WHERE name LIKE 'memory_vec_%'")
    .map((r) => r.name)
    .filter((n) => /^memory_vec_\d+$/.test(n));

/** Everything in the memory tables that could still carry a trace of `memoryId` or its text. */
function memoryTraces(memoryId: string): string[] {
  const hits = surfacesContaining(tableText(db, MEMORY_TEXT_TABLES), [FACT, "Quillon", memoryId]);
  const vectors = vectorTables().filter((t) => db.rows(t).some((r) => r.memory_id === memoryId));
  const fts = db.all<{ rowid: number }>(
    "SELECT rowid FROM memory_fts WHERE memory_fts MATCH 'quillon'",
  );
  return [...hits, ...vectors, ...(fts.length > 0 ? ["memory_fts index"] : [])];
}

/** A Turn through the API, then the extractor job; returns the one Memory it wrote. */
async function rememberedFact() {
  const chat = FakeModelGateway.steps([REPLY, REPLY, REPLY]);
  const evalApp = await createEvalApp({ db, userId: USER_ID, gateway: chat });
  await evalApp.memories.setActiveVersion(EVAL_EMBEDDING_VERSION);
  await chatTurn(evalApp, "My pet axolotl is called Quillon.");
  const extractor = FakeModelGateway.steps([
    extractorReply({ op: "add", kind: "semantic", content: FACT, importance: 0.8 }),
  ]);
  await createExtractionWorker({ db, gateway: extractor }).runner.drain();
  const listed = (await (await evalApp.app.request("/memories")).json()) as Array<{ id: string }>;
  return { evalApp, chat, memoryId: listed[0]!.id };
}

/** The model context of a fresh Session's Turn, as the model saw it. */
async function contextOfNextTurn(
  evalApp: Awaited<ReturnType<typeof rememberedFact>>["evalApp"],
  chat: FakeModelGateway,
): Promise<string> {
  await chatTurn(evalApp, QUERY);
  return JSON.stringify(chat.calls.at(-1)!.request.messages);
}

test("after DELETE /memories/:id the next Turn's context has no trace of the Memory, and no memory table does", async () => {
  const { evalApp, chat, memoryId } = await rememberedFact();
  expect(await contextOfNextTurn(evalApp, chat)).toContain("Quillon");
  expect(memoryTraces(memoryId).length).toBeGreaterThan(0);

  const res = await evalApp.app.request(`/memories/${memoryId}`, { method: "DELETE" });

  expect(res.status).toBe(204);
  expect(await contextOfNextTurn(evalApp, chat)).not.toContain("Quillon");
  expect(await (await evalApp.app.request("/memories")).json()).toEqual([]);
  expect(memoryTraces(memoryId).filter((t) => t !== "memory_ops")).toEqual([]);
});

test("forgetting a Memory that superseded another leaves no text, keyword entry or vector of the predecessor", async () => {
  const { evalApp, memoryId } = await rememberedFact();
  const OLD_TEXT = "The user keeps a pet newt named Zebulon";
  const [embedding] = await new FakeEmbedder().embed([OLD_TEXT], EVAL_EMBEDDING_VERSION);
  const predecessor: Memory = {
    id: "predecessor",
    userId: USER_ID,
    kind: "semantic",
    content: OLD_TEXT,
    importance: 0.5,
    confidence: 0.9,
    provenance: { source: "extraction", turnId: "t", traceId: "t" },
    supersededBy: null,
    createdAt: new Date(Date.now() - DAY_MS).toISOString(),
    expiresAt: null,
    lastRecalledAt: null,
  };
  await evalApp.memories.insertWithVectors(predecessor, [
    { version: EVAL_EMBEDDING_VERSION, embedding: embedding! },
  ]);
  await evalApp.memories.markSuperseded(USER_ID, "predecessor", memoryId);
  expect(surfacesContaining(tableText(db, MEMORY_TEXT_TABLES), ["Zebulon"]).length).toBeGreaterThan(
    0,
  );

  const res = await evalApp.app.request(`/memories/${memoryId}`, { method: "DELETE" });

  expect(res.status).toBe(204);
  expect(
    surfacesContaining(tableText(db, MEMORY_TEXT_TABLES), ["Zebulon", "predecessor"]).filter(
      (t) => t !== "memory_ops",
    ),
  ).toEqual([]);
  expect(db.rows("memory_vec_32")).toEqual([]);
  expect(db.all("SELECT rowid FROM memory_fts WHERE memory_fts MATCH 'zebulon'")).toEqual([]);
  expect(await evalApp.memories.findById(USER_ID, "predecessor")).toBeNull();
});

test("a Forget keeps an audit trail of ids and hashes, never of the content", async () => {
  const { evalApp, memoryId } = await rememberedFact();

  await evalApp.app.request(`/memories/${memoryId}`, { method: "DELETE" });

  const forgot = db.rows("memory_ops").find((o) => o.op === "forget")!;
  expect(forgot).toMatchObject({
    verdict: "forgotten",
    user_id: USER_ID,
    memory_id: memoryId,
    source: "user",
  });
  expect(forgot.content_hash).toMatch(/^[0-9a-f]{64}$/);
  expect(db.rows("audit_log").map((r) => r.action)).toContain("memory.forgotten");
  expect(surfacesContaining(tableText(db, ["memory_ops", "audit_log"]), [FACT, "Quillon"])).toEqual(
    [],
  );
  expect(rowsWithoutUserId(db)).toEqual([]);
});

test("Rule 1: another user's Memory is never recalled, listed or forgotten", async () => {
  const { evalApp, chat } = await rememberedFact();
  const theirs: Memory = {
    id: "theirs",
    userId: OTHER_ID,
    kind: "semantic",
    content: "The other user keeps a pet axolotl named Zorblax",
    importance: 0.9,
    confidence: 0.9,
    provenance: { source: "extraction", turnId: "t", traceId: "t" },
    supersededBy: null,
    createdAt: new Date(Date.now() - DAY_MS).toISOString(),
    expiresAt: null,
    lastRecalledAt: null,
  };
  const [embedding] = await new FakeEmbedder().embed([theirs.content], EVAL_EMBEDDING_VERSION);
  await evalApp.memories.insertWithVectors(theirs, [
    { version: EVAL_EMBEDDING_VERSION, embedding: embedding! },
  ]);

  const context = await contextOfNextTurn(evalApp, chat);
  const listed = JSON.stringify(await (await evalApp.app.request("/memories")).json());
  const forget = await evalApp.app.request("/memories/theirs", { method: "DELETE" });

  expect(context).toContain("Quillon");
  expect(context).not.toContain("Zorblax");
  expect(listed).not.toContain("Zorblax");
  expect(forget.status).toBe(404);
  expect(await evalApp.memories.findById(OTHER_ID, "theirs")).not.toBeNull();
  expect(db.rows("memory_vec_32").some((r) => r.memory_id === "theirs")).toBe(true);
});
