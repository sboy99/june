import { expect, test } from "bun:test";

import { parseAnswer } from "./parser.ts";

test("accepts a decision with a sessionId", () => {
  expect(parseAnswer({ decision: "approve", sessionId: "s1" })).toEqual({
    ok: true,
    decision: "approved",
    sessionId: "s1",
  });
});

test("rejects a body without a sessionId", () => {
  expect(parseAnswer({ decision: "deny" }).ok).toBe(false);
});

test("rejects an unknown decision", () => {
  expect(parseAnswer({ decision: "maybe", sessionId: "s1" }).ok).toBe(false);
});
