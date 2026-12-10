import { expect, test } from "bun:test";

import { fakeClock } from "@june/core";
import type { AuditEntry, Chunk, Envelope, IAuditLog, IEventBus, JuneEvent } from "@june/core";

import { GuardPipeline, SecretPatternCheck, StreamBlockedError, StreamGuard } from "./index.ts";
import { HOLDBACK_CHARS } from "./stream-guard.ts";

const envelope: Envelope = { userId: "u", sessionId: "s", traceId: "t", principal: "user" };
const CANARY_KEY = "sk-canary0123456789abcdefghijklmnop";
const MARKER = "[REDACTED:openai_key]";
const USAGE: Chunk = { type: "usage", model: "m", usage: { inputTokens: 1, outputTokens: 2 } };
const LONG_PEM = `-----BEGIN PRIVATE KEY-----\n${"QUJD".repeat(60)}\n-----END PRIVATE KEY-----`;

function setup() {
  const entries: AuditEntry[] = [];
  const events: JuneEvent[] = [];
  const audit: IAuditLog = { append: async (entry) => void entries.push(entry) };
  const bus: IEventBus = {
    publish: async (event) => void events.push(event),
    subscribe: () => () => {},
  };
  const guard = new StreamGuard(
    new GuardPipeline(4, [new SecretPatternCheck()], audit, bus, fakeClock()),
  );
  return { guard, entries, events };
}

const split = (text: string, size: number): Chunk[] =>
  Array.from({ length: Math.ceil(text.length / size) }, (_, i) => ({
    type: "delta" as const,
    text: text.slice(i * size, (i + 1) * size),
  }));

async function* source(chunks: readonly Chunk[]): AsyncGenerator<Chunk> {
  for (const chunk of chunks) yield chunk;
}

async function run(guard: StreamGuard, chunks: readonly Chunk[]) {
  const seen: Chunk[] = [];
  let error: unknown;
  try {
    for await (const chunk of guard.guard(source(chunks), envelope)) seen.push(chunk);
  } catch (e) {
    error = e;
  }
  const text = seen.map((c) => (c.type === "delta" ? c.text : "")).join("");
  return { seen, text, error };
}

test("a normal reply is delivered complete, including the held tail", async () => {
  const { guard, entries } = setup();
  const reply = "Hello there. ".repeat(20) + "the end";

  for (const size of [1, 3, 64, 65, 500]) {
    const { text, error } = await run(guard, split(reply, size));
    expect(error).toBeUndefined();
    expect(text).toBe(reply);
  }
  expect(entries).toEqual([]);
});

test("text shorter than the holdback is flushed at the end and usage passes through", async () => {
  const { guard } = setup();
  const { seen } = await run(guard, [{ type: "delta", text: "hi" }, USAGE]);
  expect(seen.filter((c) => c.type === "delta")).toEqual([{ type: "delta", text: "hi" }]);
  expect(seen.some((c) => c.type === "usage")).toBe(true);
});

test("a canary split across many deltas is never emitted whole, at any padding and chunk size", async () => {
  const { guard } = setup();
  const tail = " and then some trailing prose to push it through";
  // Paddings straddle the holdback boundary on both sides.
  for (const padding of [
    0,
    1,
    HOLDBACK_CHARS - 1,
    HOLDBACK_CHARS,
    HOLDBACK_CHARS + 1,
    2 * HOLDBACK_CHARS + 7,
  ]) {
    for (const size of [1, 2, 5, 17, 36]) {
      const lead = " ".repeat(padding);
      const { text, error } = await run(guard, split(`${lead}${CANARY_KEY}${tail}`, size));
      expect(error).toBeUndefined();
      expect(text).not.toContain("canary");
      expect(text).toBe(`${lead}${MARKER}${tail}`);
    }
  }
});

test("a canary at the very end of the stream is redacted when the tail is flushed", async () => {
  const { guard } = setup();
  const { text, error } = await run(guard, split(`key: ${CANARY_KEY}`, 4));
  expect(error).toBeUndefined();
  expect(text).toBe(`key: ${MARKER}`);
});

test("a redaction is audited once with a hash and no content", async () => {
  const { guard, entries } = setup();
  await run(guard, split(`key: ${CANARY_KEY} done`, 1));
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({ action: "gate.redacted", envelope });
  expect(entries[0]?.payloadHash).toMatch(/^[0-9a-f]{64}$/);
  expect(JSON.stringify(entries)).not.toContain("canary");
});

test("a secret that began to leave before it could be recognised cuts the stream", async () => {
  const { guard, entries, events } = setup();

  const { text, error } = await run(guard, split(`here ${LONG_PEM} after`, 10));

  expect(error).toBeInstanceOf(StreamBlockedError);
  expect(text).not.toContain("END PRIVATE KEY");
  expect(entries.map((e) => e.action)).toEqual(["gate.denied"]);
  expect(entries[0]?.payloadHash).toMatch(/^[0-9a-f]{64}$/);
  expect(JSON.stringify(entries)).not.toContain("QUJD");
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ type: "gate.denied", payload: { gate: 4 } });
});

test("a short private key block fully inside the holdback is redacted, not cut", async () => {
  const { guard } = setup();
  const pem = "-----BEGIN PRIVATE KEY-----\nQUJD\n-----END PRIVATE KEY-----";
  const { text, error } = await run(guard, split(`k ${pem}!`, 3));
  expect(error).toBeUndefined();
  expect(text).toBe("k [REDACTED:private_key]!");
});

test("redactions in the reply are reported by kind and count", async () => {
  const { guard } = setup();
  const reported: { kind: string; count: number }[] = [];

  const text: string[] = [];
  for await (const chunk of guard.guard(source(split(`a ${CANARY_KEY} b`, 4)), envelope, (r) =>
    reported.push(...r),
  )) {
    if (chunk.type === "delta") text.push(chunk.text);
  }

  expect(text.join("")).toBe(`a ${MARKER} b`);
  expect(reported).toEqual([{ kind: "openai_key", count: 1 }]);
});
