import { expect, test } from "bun:test";
import type { Message } from "@june/core";
import { ContextBuilder } from "./context-builder.ts";
import { PersonaProvider } from "./persona-provider.ts";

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
  const persona = await PersonaProvider.load("p.md", async () => "Be direct.");

  const messages = await new ContextBuilder(persona, 1000).build([message("assistant", "")], "next");

  expect(messages.map((m) => m.role)).toEqual(["system", "user"]);
});

test("orders persona, whole history, then the new user message", async () => {
  const persona = await PersonaProvider.load("p.md", async () => "Be direct.");
  const builder = new ContextBuilder(persona, 1000);

  const messages = await builder.build([message("user", "hi"), message("assistant", "hello")], "next");

  expect(messages).toEqual([
    { role: "system", content: "Be direct." },
    { role: "user", content: "hi" },
    { role: "assistant", content: "hello" },
    { role: "user", content: "next" },
  ]);
});

test("sends the newest whole Turns that fit the history budget and drops older ones", async () => {
  const persona = await PersonaProvider.load("p.md", async () => "Be direct.");
  const builder = new ContextBuilder(persona, 4);
  const history = [
    message("user", "aaaaaaaa"),
    message("assistant", "bbbbbbbb"),
    message("user", "cccccccc"),
    message("assistant", "dddddddd"),
  ];

  const messages = await builder.build(history, "next");

  expect(messages.map((m) => m.content)).toEqual(["Be direct.", "cccccccc", "dddddddd", "next"]);
});

test("always includes the new user message, even when the budget is zero", async () => {
  const persona = await PersonaProvider.load("p.md", async () => "Be direct.");
  const builder = new ContextBuilder(persona, 0);

  const messages = await builder.build([message("user", "hi"), message("assistant", "hello")], "x".repeat(400));

  expect(messages.map((m) => m.role)).toEqual(["system", "user"]);
  expect(messages[1]?.content).toBe("x".repeat(400));
});

test("drops a single Turn larger than the budget instead of truncating it", async () => {
  const persona = await PersonaProvider.load("p.md", async () => "Be direct.");
  const builder = new ContextBuilder(persona, 5);
  const history = [message("user", "q".repeat(40)), message("assistant", "a")];

  expect((await builder.build(history, "next")).map((m) => m.content)).toEqual(["Be direct.", "next"]);
});

test("a reply-less trailing user message is its own Turn and is kept when it fits", async () => {
  const persona = await PersonaProvider.load("p.md", async () => "Be direct.");
  const builder = new ContextBuilder(persona, 2);
  const history = [message("user", "old old old"), message("assistant", "reply"), message("user", "orphan")];

  expect((await builder.build(history, "next")).map((m) => m.content)).toEqual(["Be direct.", "orphan", "next"]);
});
