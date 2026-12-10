import { expect, test } from "bun:test";

import { parseSendMessage } from "./parser.ts";

test("accepts a non-empty content string", () => {
  expect(parseSendMessage({ content: "hi" })).toEqual({ ok: true, content: "hi" });
});

test("rejects empty, non-string, missing and non-object bodies", () => {
  const results = ["", 42, undefined].map((content) => parseSendMessage({ content }).ok);
  expect([...results, parseSendMessage(undefined).ok, parseSendMessage("x").ok]).toEqual([
    false,
    false,
    false,
    false,
    false,
  ]);
});
