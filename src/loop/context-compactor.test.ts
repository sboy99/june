import { expect, test } from "bun:test";
import type { ModelMessage } from "@june/core";
import { ContextCompactor } from "./context-compactor.ts";

const tool = (callId: string, size: number): ModelMessage => ({ role: "tool", callId, content: "x".repeat(size) });
const user = (content: string): ModelMessage => ({ role: "user", content });

// window 1000 tokens, reserve 500 => compaction above 500 input tokens (2000 chars).
const compactor = new ContextCompactor({ windowTokens: 1000, reserveTokens: 500 });

test("a context under the threshold is returned unchanged", () => {
  const messages = [user("hi"), tool("a", 400)];
  expect(compactor.compact(messages, 0)).toEqual(messages);
});

test("the oldest tool results are elided first until the context fits, the newest stays intact", () => {
  const messages = [user("q"), tool("a", 1200), tool("b", 1200), tool("c", 1200)];

  const out = compactor.compact(messages, 0);

  expect(out[1]).toEqual({ role: "tool", callId: "a", content: "[result elided, 1200 chars]" });
  expect(out[2]).toEqual({ role: "tool", callId: "b", content: "[result elided, 1200 chars]" });
  expect(out[3]).toEqual(messages[3]!);
});

test("elision stops as soon as the context fits", () => {
  const messages = [user("q"), tool("a", 1200), tool("b", 600), tool("c", 600)];

  const out = compactor.compact(messages, 0);

  expect(out[1]!.content).toBe("[result elided, 1200 chars]");
  expect(out[2]).toEqual(messages[2]!);
});

test("tool results before the current Loop are never touched", () => {
  const messages = [tool("old", 3000), user("q"), tool("a", 1200), tool("b", 1200)];

  const out = compactor.compact(messages, 1);

  expect(out[0]).toEqual(messages[0]!);
  expect(out[2]!.content).toBe("[result elided, 1200 chars]");
});

test("the newest tool result is kept even when it alone is over the threshold", () => {
  const messages = [user("q"), tool("a", 5000)];
  expect(compactor.compact(messages, 0)).toEqual(messages);
});

test("compaction is deterministic and does not mutate its input", () => {
  const messages = [user("q"), tool("a", 1200), tool("b", 1200), tool("c", 1200)];
  const snapshot = JSON.stringify(messages);

  const first = compactor.compact(messages, 0);
  const second = compactor.compact(messages, 0);

  expect(second).toEqual(first);
  expect(JSON.stringify(messages)).toBe(snapshot);
});

test("compacting an already compacted context changes nothing", () => {
  const once = compactor.compact([user("q"), tool("a", 1200), tool("b", 1200), tool("c", 1200)], 0);
  expect(compactor.compact(once, 0)).toEqual(once);
});

test("the offered tool definitions come out of the input budget", () => {
  const messages = [user("q"), tool("a", 1200), tool("b", 400)];
  expect(compactor.compact(messages, 0)).toEqual(messages);

  const out = compactor.compact(messages, 0, 200);

  expect(out[1]!.content).toBe("[result elided, 1200 chars]");
});
