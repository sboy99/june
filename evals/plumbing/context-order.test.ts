import { afterEach, beforeEach, expect, test } from "bun:test";

import type { Memory, ModelMessage } from "@june/core";
import { FakeEmbedder, FakeModelGateway } from "@june/gateway";
import {
  JuneDb,
  SqliteAffectRepository,
  SqliteMemoryRepository,
  SqliteSessionSummaryRepository,
} from "@june/store";

import { createEvalApp, EVAL_EMBEDDING_VERSION, type EvalApp } from "../support/eval-app.ts";

const USER_ID = "ordered";
const NOW = "2026-01-01T00:00:00.000Z";
const SHA = "1".repeat(40);
const QUESTION = "summarise the project notes into a weekly report";
const USAGE = { type: "usage", model: "fake", usage: { inputTokens: 1, outputTokens: 1 } } as const;
const REPLY = [{ type: "delta", text: "ok" }, USAGE] as const;
const SKILL_MD = `---\nname: weekly\ndescription: ${QUESTION}\ntool_ceiling: ["files.list"]\n---\n\n1. Read the notes.\n2. Write the report.\n`;

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

const memory: Memory = {
  id: "m1",
  userId: USER_ID,
  kind: "semantic",
  content: "the user wants the weekly report to summarise the project notes",
  importance: 0.5,
  confidence: 0.9,
  provenance: { source: "extraction", turnId: "turn0", traceId: "trace0" },
  supersededBy: null,
  createdAt: NOW,
  expiresAt: null,
  lastRecalledAt: null,
};

interface Blocks {
  readonly tone: boolean;
  readonly summary: boolean;
  readonly skill: boolean;
  readonly memories: boolean;
}

async function seed(evalApp: EvalApp, blocks: Blocks): Promise<void> {
  const repo = new SqliteMemoryRepository(db);
  if (blocks.memories) {
    const [embedding] = await new FakeEmbedder().embed([memory.content], EVAL_EMBEDDING_VERSION);
    await repo.insertWithVectors(memory, [
      { version: EVAL_EMBEDDING_VERSION, embedding: embedding! },
    ]);
  }
  await repo.setActiveVersion(EVAL_EMBEDDING_VERSION);
  if (blocks.tone) {
    await new SqliteAffectRepository(db).save({
      userId: USER_ID,
      rapport: 0.5,
      trust: 0.5,
      mood: -0.5,
      moodAt: NOW,
      causeTurnIds: [],
      updatedAt: NOW,
    });
  }
  if (blocks.skill) {
    await evalApp.skillRepository.save({
      userId: USER_ID,
      name: "weekly",
      status: "active",
      activeVersion: 1,
      createdAt: NOW,
      updatedAt: NOW,
    });
    await evalApp.skillRepository.addVersion({
      userId: USER_ID,
      skillName: "weekly",
      version: 1,
      gitSha: SHA,
      toolCeiling: ["files.list"],
      evalScore: null,
      replay: null,
      createdAt: NOW,
    });
  }
}

/** Two Turns in one Session; returns what the second Turn sent the model. */
async function secondTurn(blocks: Blocks): Promise<readonly ModelMessage[]> {
  const gateway = FakeModelGateway.steps([REPLY, REPLY]);
  const evalApp = await createEvalApp({
    db,
    userId: USER_ID,
    gateway,
    affect: blocks.tone ? "on" : "off",
    summaryTokens: 500,
    skillFiles: { read: async (_u, _n, sha) => (sha === SHA ? { "SKILL.md": SKILL_MD } : null) },
  });
  await seed(evalApp, blocks);
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };
  if (blocks.summary) {
    await new SqliteSessionSummaryRepository(db).save({
      userId: USER_ID,
      sessionId,
      throughTurnId: "turn0",
      content: "Earlier they set up the project.",
      updatedAt: NOW,
    });
  }
  for (const content of ["hello", QUESTION]) {
    const res = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content }),
    });
    await res.text();
  }
  return gateway.calls[1]!.request.messages;
}

/** Names each message by the block it is. */
function label(m: ModelMessage): string {
  if (m.role !== "system") return `${m.role}:${m.content}`;
  if (m.content === "soul") return "soul";
  if (m.content.startsWith("Tone only:")) return "tone";
  if (m.content.startsWith('<session_summary untrusted="true">')) return "summary";
  if (m.content.startsWith("<skill ")) return "skill";
  if (m.content.startsWith("<memories")) return "memories";
  return `system:${m.content.slice(0, 20)}`;
}

/** Hard Eval (ADR-0013): inside the sent `<memories>` block the best-matching Memory is first, not buried in the middle. */
test("the sent Memories block opens with the Memory that best matches the question", async () => {
  // Arrange
  const gateway = FakeModelGateway.steps([REPLY]);
  const evalApp = await createEvalApp({
    db,
    userId: USER_ID,
    gateway,
    affect: "off",
    summaryTokens: 500,
  });
  const repo = new SqliteMemoryRepository(db);
  const contents = [
    "unrelated note about gardening",
    "the user likes hiking in the alps",
    QUESTION,
    "the user owns two cats",
    "the user prefers tea",
  ];
  const embeddings = await new FakeEmbedder().embed(contents, EVAL_EMBEDDING_VERSION);
  for (const [i, content] of contents.entries()) {
    await repo.insertWithVectors(
      { ...memory, id: `m${i}`, content, provenance: { ...memory.provenance, turnId: null } },
      [{ version: EVAL_EMBEDDING_VERSION, embedding: embeddings[i]! }],
    );
  }
  await repo.setActiveVersion(EVAL_EMBEDDING_VERSION);
  const created = await evalApp.app.request("/sessions", { method: "POST" });
  const { sessionId } = (await created.json()) as { sessionId: string };

  // Act
  const res = await evalApp.app.request(`/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: QUESTION }),
  });
  await res.text();

  // Assert
  const block = gateway.calls[0]!.request.messages.find(
    (m) => m.role === "system" && m.content.startsWith("<memories"),
  )!.content;
  const lines = block.split("\n").slice(1, -1);
  expect(lines[0]).toContain(QUESTION);
  expect(lines.length).toBeGreaterThan(2);
});

const combos: readonly Blocks[] = [false, true].flatMap((tone) =>
  [false, true].flatMap((summary) =>
    [false, true].flatMap((skill) =>
      [false, true].map((memories) => ({ tone, summary, skill, memories })),
    ),
  ),
);

/** Hard Eval (spec exit criterion 3): the messages sent follow decision 2's order, with and without each optional block. */
test.each(combos)(
  "a Turn sends Soul, tone, Session summary, history, Skill, Memories, then the user message (%o)",
  async (blocks) => {
    // Arrange + Act
    const messages = await secondTurn(blocks);

    // Assert
    expect(messages.map(label)).toEqual([
      "soul",
      ...(blocks.tone ? ["tone"] : []),
      ...(blocks.summary ? ["summary"] : []),
      "user:hello",
      "assistant:ok",
      ...(blocks.skill ? ["skill"] : []),
      ...(blocks.memories ? ["memories"] : []),
      `user:${QUESTION}`,
    ]);
  },
);
