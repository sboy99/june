import { afterEach, beforeEach, expect, test } from "bun:test";

import { loadRecallConfig } from "@june/config";
import { DAY_MS, type Memory, type ModelMessage } from "@june/core";
import { FakeEmbedder, FakeModelGateway } from "@june/gateway";
import { JuneDb, SqliteMemoryRepository, SqliteMessageRepository } from "@june/store";

import { createEvalApp, EVAL_EMBEDDING_VERSION } from "../support/eval-app.ts";

// Exit criterion 4 (D4): a Memory below the floor, or whose Turn is in the history window, never
// reaches the model; one above the floor from an older Turn does.

const USER_ID = "filtered";
const REPLY = [
  { type: "delta", text: "ok" },
  { type: "usage", model: "fake", usage: { inputTokens: 1, outputTokens: 1 } },
] as const;

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

const memory = (id: string, content: string, turnId: string | null): Memory => ({
  id,
  userId: USER_ID,
  kind: "semantic",
  content,
  importance: 0.5,
  confidence: 0.9,
  provenance:
    turnId === null
      ? { source: "reflection", turnId: null, traceId: "trace0" }
      : { source: "extraction", turnId, traceId: "trace0" },
  supersededBy: null,
  createdAt: new Date(Date.now() - DAY_MS).toISOString(),
  expiresAt: null,
  lastRecalledAt: null,
});

async function seed(memories: readonly Memory[]): Promise<void> {
  const repo = new SqliteMemoryRepository(db);
  const embedder = new FakeEmbedder();
  for (const m of memories) {
    const [embedding] = await embedder.embed([m.content], EVAL_EMBEDDING_VERSION);
    await repo.insertWithVectors(m, [{ version: EVAL_EMBEDDING_VERSION, embedding: embedding! }]);
  }
  await repo.setActiveVersion(EVAL_EMBEDDING_VERSION);
}

/** One Session with one eval app; `say` sends a Turn and returns the messages the model got for it. */
async function session(minRelevance?: number) {
  const gateway = FakeModelGateway.steps([REPLY, REPLY]);
  const recall =
    minRelevance === undefined ? loadRecallConfig({}) : { ...loadRecallConfig({}), minRelevance };
  const { app } = await createEvalApp({ db, userId: USER_ID, gateway, memory: { recall } });
  const created = await app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  const say = async (content: string): Promise<readonly ModelMessage[]> => {
    const before = gateway.calls.length;
    const res = await app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content }),
    });
    expect(await res.text()).toContain("event: done");
    return gateway.calls[before]!.request.messages;
  };
  const turnIdOf = async (content: string): Promise<string> => {
    const stored = await new SqliteMessageRepository(db).listBySession(USER_ID, sessionId);
    return stored.find((m) => m.role === "user" && m.content === content)!.id;
  };
  return { say, turnIdOf };
}

const memoriesBlock = (messages: readonly ModelMessage[]): string =>
  messages.find((m) => m.role === "system" && m.content.startsWith("<memories"))?.content ?? "";

test("a Memory below the relevance floor never reaches the model; one above it does", async () => {
  // Both searches find the tea Memory (relevance near 1); only the vector search finds the
  // bicycle one (relevance at most 0.5), so a 0.6 floor keeps it out though budget is left.
  await seed([
    memory("strong", "the user drinks green tea every morning", null),
    memory("weak", "the user owns a red bicycle", null),
  ]);
  const { say } = await session(0.6);

  const block = memoriesBlock(await say("which green tea do I drink?"));

  expect(block).toContain("green tea every morning");
  expect(block).not.toContain("red bicycle");
});

test("the default floor still sends a Memory only one search finds near the top", async () => {
  await seed([memory("only-vector", "the user owns a red bicycle", null)]);
  const { say } = await session();

  expect(memoriesBlock(await say("which green tea do I drink?"))).toContain("red bicycle");
});

test("a Memory from a Turn in the history window never reaches the model; one from an older Turn does", async () => {
  const { say, turnIdOf } = await session();
  await say("I drink green tea every morning");
  const inWindow = await turnIdOf("I drink green tea every morning");
  await seed([
    memory("dup", "the user drinks green tea every morning", inWindow),
    memory("older", "the user prefers green tea from Japan", "an-older-turn"),
    memory("reflected", "the user likes green tea rituals", null),
  ]);

  const messages = await say("which green tea do I like?");

  expect(messages.map((m) => m.content)).toContain("I drink green tea every morning");
  const block = memoriesBlock(messages);
  expect(block).not.toContain("drinks green tea every morning");
  expect(block).toContain("green tea from Japan");
  expect(block).toContain("green tea rituals");
});
