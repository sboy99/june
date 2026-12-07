import { expect, test } from "bun:test";
import type { Message } from "@june/core";
import { ContextBuilder } from "./context-builder.ts";
import { PersonaProvider } from "./persona-provider.ts";

const message = (role: Message["role"], content: string): Message => ({
  id: crypto.randomUUID(),
  sessionId: "s",
  userId: "u",
  role,
  content,
  redactions: [],
  partial: false,
  traceId: "t",
  createdAt: "2026-01-01T00:00:00.000Z",
});

test("leaves out empty messages, such as a reply that failed before any text", async () => {
  const persona = await PersonaProvider.load("p.md", async () => "Be direct.");

  const messages = new ContextBuilder(persona).build([message("assistant", "")], "next");

  expect(messages.map((m) => m.role)).toEqual(["system", "user"]);
});

test("orders persona, whole history, then the new user message", async () => {
  const persona = await PersonaProvider.load("p.md", async () => "Be direct.");
  const builder = new ContextBuilder(persona);

  const messages = builder.build([message("user", "hi"), message("assistant", "hello")], "next");

  expect(messages).toEqual([
    { role: "system", content: "Be direct." },
    { role: "user", content: "hi" },
    { role: "assistant", content: "hello" },
    { role: "user", content: "next" },
  ]);
});
