import { expect, test } from "bun:test";

import type { Envelope, IMemoryReader, IToneSource, ITraceSpan, Memory, Message } from "@june/core";

import { ContextBuilder } from "./context-builder.ts";
import { SoulProvider } from "./soul-provider.ts";

const envelope: Envelope = { userId: "u1", sessionId: "s", traceId: "t", principal: "user" };
const parent: ITraceSpan = {
  setAttribute: () => undefined,
  setError: () => undefined,
  end: () => undefined,
};

const message = (role: Message["role"], content: string): Message => ({
  id: crypto.randomUUID(),
  sessionId: "s",
  userId: "u1",
  role,
  kind: "chat",
  content,
  redactions: [],
  partial: false,
  traceId: "t",
  createdAt: "2026-01-01T00:00:00.000Z",
});

const memory: Memory = {
  id: "m1",
  userId: "u1",
  kind: "semantic",
  content: "likes tea",
  importance: 0.5,
  confidence: 0.9,
  provenance: { source: "extraction", turnId: "turn", traceId: "t0" },
  supersededBy: null,
  createdAt: "2026-05-01T10:00:00.000Z",
  expiresAt: null,
  lastRecalledAt: null,
};

const reader = (memories: readonly Memory[]): IMemoryReader => ({
  recall: async () => memories.map((m) => ({ memory: m, score: 1, relevance: 1 })),
});
const tone = (hint: string | null): IToneSource => ({ toneHint: async () => hint });

test("the budget counts each component of the built context with the chars/4 rule", async () => {
  // Arrange: "Be direct." is 10 chars (3 tokens); "gentle" 6 (2); history "hi" + "hello" 1 + 2; "next" 4 (1).
  const soul = await SoulProvider.load("p.md", async () => "Be direct.");
  const builder = new ContextBuilder({
    soul,
    window: { windowTokens: 1000, reserveTokens: 0 },
    memory: { reader: reader([memory]), tokens: 800 },
    tone: tone("gentle"),
  });

  // Act
  const { budget } = await builder.build(
    [message("user", "hi"), message("assistant", "hello")],
    "next",
    { envelope, parent },
  );

  // Assert: the block is 3 lines, 27 + 34 + 11 chars plus 2 newlines = 74 chars → 19 tokens.
  expect(budget.tokens).toEqual({
    soul: 3,
    tone: 2,
    session_summary: 0,
    history: 3,
    skill: 0,
    memories: 19,
    tools: 0,
    user_message: 1,
  });
  expect(budget.totalTokens).toBe(28);
});

test("history counts only the Turns kept in the window, and absent blocks count 0", async () => {
  const soul = await SoulProvider.load("p.md", async () => "SOUL");
  const builder = new ContextBuilder({
    soul,
    window: { windowTokens: 4, reserveTokens: 0 },
    memory: { reader: reader([]), tokens: 800 },
    tone: tone(null),
  });
  const history = [
    message("user", "x".repeat(40)),
    message("assistant", "y".repeat(40)),
    message("user", "orphan"),
  ];

  const { messages, budget } = await builder.build(history, "q", { envelope, parent });

  expect(messages.map((m) => m.content)).toEqual(["SOUL", "orphan", "q"]);
  expect(budget.tokens).toMatchObject({
    soul: 1,
    tone: 0,
    history: 2,
    skill: 0,
    memories: 0,
    user_message: 1,
  });
});
