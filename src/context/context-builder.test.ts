import { expect, test } from "bun:test";

import { estimateToolSpecsTokens } from "@june/core";
import type { Message, Policy } from "@june/core";

import { ContextBuilder } from "./context-builder.ts";
import { SoulProvider } from "./soul-provider.ts";

const message = (role: Message["role"], content: string): Message => ({
  id: crypto.randomUUID(),
  sessionId: "s",
  userId: "u",
  role,
  kind: "chat",
  content,
  redactions: [],
  partial: false,
  traceId: "t",
  createdAt: "2026-01-01T00:00:00.000Z",
});

test("leaves out empty messages, such as a reply that failed before any text", async () => {
  const soul = await SoulProvider.load("p.md", async () => "Be direct.");

  const { messages } = await new ContextBuilder({
    soul,
    window: { windowTokens: 1000, reserveTokens: 0 },
  }).build([message("assistant", "")], "next");

  expect(messages.map((m) => m.role)).toEqual(["system", "user"]);
});

test("orders soul, whole history, then the new user message", async () => {
  const soul = await SoulProvider.load("p.md", async () => "Be direct.");
  const builder = new ContextBuilder({ soul, window: { windowTokens: 1000, reserveTokens: 0 } });

  const { messages } = await builder.build(
    [message("user", "hi"), message("assistant", "hello")],
    "next",
  );

  expect(messages).toEqual([
    { role: "system", content: "Be direct." },
    { role: "user", content: "hi" },
    { role: "assistant", content: "hello" },
    { role: "user", content: "next" },
  ]);
});

// The Soul ("Be direct.", 3 tokens) and the new message ("next", 1 token) come out of the window first.
test("sends the newest whole Turns that fit the history budget and drops older ones", async () => {
  const soul = await SoulProvider.load("p.md", async () => "Be direct.");
  const builder = new ContextBuilder({ soul, window: { windowTokens: 8, reserveTokens: 0 } });
  const history = [
    message("user", "aaaaaaaa"),
    message("assistant", "bbbbbbbb"),
    message("user", "cccccccc"),
    message("assistant", "dddddddd"),
  ];

  const { messages } = await builder.build(history, "next");

  expect(messages.map((m) => m.content)).toEqual(["Be direct.", "cccccccc", "dddddddd", "next"]);
});

test("always includes the new user message, even when the budget is zero", async () => {
  const soul = await SoulProvider.load("p.md", async () => "Be direct.");
  const builder = new ContextBuilder({ soul, window: { windowTokens: 0, reserveTokens: 0 } });

  const { messages } = await builder.build(
    [message("user", "hi"), message("assistant", "hello")],
    "x".repeat(400),
  );

  expect(messages.map((m) => m.role)).toEqual(["system", "user"]);
  expect(messages[1]?.content).toBe("x".repeat(400));
});

test("drops a single Turn larger than the budget instead of truncating it", async () => {
  const soul = await SoulProvider.load("p.md", async () => "Be direct.");
  const builder = new ContextBuilder({ soul, window: { windowTokens: 9, reserveTokens: 0 } });
  const history = [message("user", "q".repeat(40)), message("assistant", "a")];

  expect((await builder.build(history, "next")).messages.map((m) => m.content)).toEqual([
    "Be direct.",
    "next",
  ]);
});

test("a reply-less trailing user message is its own Turn and is kept when it fits", async () => {
  const soul = await SoulProvider.load("p.md", async () => "Be direct.");
  const builder = new ContextBuilder({ soul, window: { windowTokens: 6, reserveTokens: 0 } });
  const history = [
    message("user", "old old old"),
    message("assistant", "reply"),
    message("user", "orphan"),
  ];

  expect((await builder.build(history, "next")).messages.map((m) => m.content)).toEqual([
    "Be direct.",
    "orphan",
    "next",
  ]);
});

test("the history budget is window − reserve − Soul − tools − new message", async () => {
  const soul = await SoulProvider.load("p.md", async () => "Be direct.");
  const history = [message("user", "aaaaaaaa"), message("assistant", "bbbbbbbb")];
  const envelope = { userId: "u", sessionId: "s", traceId: "t", principal: "user" as const };
  const policy: Policy = {
    principal: "user",
    grant: [],
    budgets: { maxSteps: 1, maxTokens: 1, maxCostUsd: 1, maxWallMs: 1, approvalTimeoutMs: 1 },
  };
  const specs = [{ name: "t", description: "a tool", parameters: {} }];
  const toolTokens = estimateToolSpecsTokens(specs);
  const tools = {
    toolOffer: { offeredSpecs: () => specs },
    narrowToCeiling: (g: Policy["grant"]) => g,
  };
  const contents = async (
    window: { windowTokens: number; reserveTokens: number },
    withTools = false,
  ) =>
    (
      await new ContextBuilder({ soul, window, ...tools }).build(
        history,
        "next",
        withTools ? { envelope, policy } : { envelope },
      )
    ).messages.map((m) => m.content);

  expect(await contents({ windowTokens: 8, reserveTokens: 0 })).toContain("aaaaaaaa");
  expect(await contents({ windowTokens: 8, reserveTokens: 1 })).not.toContain("aaaaaaaa");
  expect(await contents({ windowTokens: 108, reserveTokens: 100 })).toContain("aaaaaaaa");
  expect(await contents({ windowTokens: 108 + toolTokens, reserveTokens: 100 }, true)).toContain(
    "aaaaaaaa",
  );
  expect(
    await contents({ windowTokens: 107 + toolTokens, reserveTokens: 100 }, true),
  ).not.toContain("aaaaaaaa");
});

test("the built context reports the window it was cut for", async () => {
  const soul = await SoulProvider.load("p.md", async () => "Be direct.");
  const window = { windowTokens: 1000, reserveTokens: 200 };

  expect((await new ContextBuilder({ soul, window }).build([], "next")).window).toEqual(window);
});
