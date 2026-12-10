import { expect, test } from "bun:test";

import type { Envelope, IMemoryReader, IToneSource, ITraceSpan } from "@june/core";

import { ContextBuilder } from "./context-builder.ts";
import { SoulProvider } from "./soul-provider.ts";

const envelope: Envelope = { userId: "u1", sessionId: "s", traceId: "t", principal: "user" };
const parent: ITraceSpan = {
  setAttribute: () => undefined,
  setError: () => undefined,
  end: () => undefined,
};
const HINT = "Tone only: be gentle.";

const soul = () => SoulProvider.load("p.md", async () => "SOUL");
const emptyReader: IMemoryReader = { recall: async () => [] };
const toneFor = (hint: string | null, asked: string[] = []): IToneSource => ({
  toneHint: async (userId) => {
    asked.push(userId);
    return hint;
  },
});

test("the tone hint is one system message right after the Soul", async () => {
  const asked: string[] = [];
  const builder = new ContextBuilder({
    soul: await soul(),
    window: { windowTokens: 1000, reserveTokens: 0 },
    memory: { reader: emptyReader, tokens: 800 },
    tone: toneFor(HINT, asked),
  });

  const { messages } = await builder.build([], "hi", { envelope, parent });

  expect(messages.map((m) => m.role)).toEqual(["system", "system", "user"]);
  expect(messages[1]?.content).toBe(HINT);
  expect(asked).toEqual(["u1"]);
});

test("a user with no Affect gets the same messages as no tone source at all", async () => {
  const withNone = new ContextBuilder({
    soul: await soul(),
    window: { windowTokens: 1000, reserveTokens: 0 },
    memory: { reader: emptyReader, tokens: 800 },
    tone: toneFor(null),
  });
  const without = new ContextBuilder({
    soul: await soul(),
    window: { windowTokens: 1000, reserveTokens: 0 },
    memory: { reader: emptyReader, tokens: 800 },
  });

  expect((await withNone.build([], "hi", { envelope, parent })).messages).toEqual(
    (await without.build([], "hi", { envelope, parent })).messages,
  );
});

test("with Affect on, the only difference is the hint message", async () => {
  const on = new ContextBuilder({
    soul: await soul(),
    window: { windowTokens: 1000, reserveTokens: 0 },
    memory: { reader: emptyReader, tokens: 800 },
    tone: toneFor(HINT),
  });
  const off = new ContextBuilder({
    soul: await soul(),
    window: { windowTokens: 1000, reserveTokens: 0 },
    memory: { reader: emptyReader, tokens: 800 },
  });

  const { messages: withHint } = await on.build([], "hi", { envelope, parent });
  const { messages: withoutHint } = await off.build([], "hi", { envelope, parent });

  expect(withHint.filter((m) => m.content !== HINT)).toEqual([...withoutHint]);
});

test("a failing tone source means a Turn without a hint", async () => {
  const broken: IToneSource = {
    toneHint: async () => {
      throw new Error("db down");
    },
  };
  const builder = new ContextBuilder({
    soul: await soul(),
    window: { windowTokens: 1000, reserveTokens: 0 },
    memory: { reader: emptyReader, tokens: 800 },
    tone: broken,
  });

  const { messages } = await builder.build([], "hi", { envelope, parent });

  expect(messages.map((m) => m.role)).toEqual(["system", "user"]);
});

test("without a Turn there is no user to read, so no hint", async () => {
  const builder = new ContextBuilder({
    soul: await soul(),
    window: { windowTokens: 1000, reserveTokens: 0 },
    tone: toneFor(HINT),
  });

  const { messages } = await builder.build([], "hi");

  expect(messages.map((m) => m.role)).toEqual(["system", "user"]);
});
