import { expect, test } from "bun:test";

import { recordedOutcome, recordedVerdict } from "../tool-calls.ts";

test.each([
  ["allow", "allow"],
  ["ask", "ask"],
  ["deny", "deny"],
  // Gate 2 has no such answer for a call: what it did not clear to run is refused.
  ["redact", "deny"],
] as const)("records Gate 2's %s as %s", (decision, verdict) => {
  expect(recordedVerdict(decision)).toBe(verdict);
});

test("a call that ran keeps its result, a failure too", () => {
  const result = { ran: true, ok: false, output: "no such file" };

  expect(recordedOutcome(result)).toEqual({ ok: false, output: "no such file" });
});

test("a call that never ran has no outcome, whatever June told the model", () => {
  const result = { ran: false, ok: false, output: "denied" };

  expect(recordedOutcome(result)).toEqual({ ok: null, output: null });
});
