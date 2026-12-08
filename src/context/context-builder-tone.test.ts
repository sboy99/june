import { expect, test } from "bun:test";
import type { Envelope, IMemoryReader, IToneSource, ITraceSpan } from "@june/core";
import { ContextBuilder } from "./context-builder.ts";
import { PersonaProvider } from "./persona-provider.ts";

const envelope: Envelope = { userId: "u1", sessionId: "s", traceId: "t", principal: "user" };
const parent: ITraceSpan = { setAttribute: () => undefined, setError: () => undefined, end: () => undefined };
const HINT = "Tone only: be gentle.";

const persona = () => PersonaProvider.load("p.md", async () => "PERSONA");
const emptyReader: IMemoryReader = { recall: async () => [] };
const toneFor = (hint: string | null, asked: string[] = []): IToneSource => ({
  toneHint: async (userId) => {
    asked.push(userId);
    return hint;
  },
});

test("the tone hint is one system message right after the Persona", async () => {
  const asked: string[] = [];
  const builder = new ContextBuilder(await persona(), 1000, { reader: emptyReader, tokens: 800 }, toneFor(HINT, asked));

  const messages = await builder.build([], "hi", { envelope, parent });

  expect(messages.map((m) => m.role)).toEqual(["system", "system", "user"]);
  expect(messages[1]?.content).toBe(HINT);
  expect(asked).toEqual(["u1"]);
});

test("a user with no Affect gets the same messages as no tone source at all", async () => {
  const withNone = new ContextBuilder(await persona(), 1000, { reader: emptyReader, tokens: 800 }, toneFor(null));
  const without = new ContextBuilder(await persona(), 1000, { reader: emptyReader, tokens: 800 });

  expect(await withNone.build([], "hi", { envelope, parent })).toEqual(await without.build([], "hi", { envelope, parent }));
});

test("with Affect on, the only difference is the hint message", async () => {
  const on = new ContextBuilder(await persona(), 1000, { reader: emptyReader, tokens: 800 }, toneFor(HINT));
  const off = new ContextBuilder(await persona(), 1000, { reader: emptyReader, tokens: 800 });

  const withHint = await on.build([], "hi", { envelope, parent });
  const withoutHint = await off.build([], "hi", { envelope, parent });

  expect(withHint.filter((m) => m.content !== HINT)).toEqual(withoutHint);
});

test("a failing tone source means a Turn without a hint", async () => {
  const broken: IToneSource = {
    toneHint: async () => {
      throw new Error("db down");
    },
  };
  const builder = new ContextBuilder(await persona(), 1000, { reader: emptyReader, tokens: 800 }, broken);

  const messages = await builder.build([], "hi", { envelope, parent });

  expect(messages.map((m) => m.role)).toEqual(["system", "user"]);
});

test("without a Turn there is no user to read, so no hint", async () => {
  const builder = new ContextBuilder(await persona(), 1000, undefined, toneFor(HINT));

  const messages = await builder.build([], "hi");

  expect(messages.map((m) => m.role)).toEqual(["system", "user"]);
});
