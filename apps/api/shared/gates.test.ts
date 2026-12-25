import { expect, test } from "bun:test";

import { fakeClock } from "@june/core";
import type { Envelope, GuardVerdict, IGuard } from "@june/core";
import { InMemorySpanExporter, Tracer } from "@june/obs";

import { inputGate } from "./gates.ts";

const envelope: Envelope = { userId: "u", sessionId: "s", traceId: "t", principal: "user" };
const tracer = new Tracer(new InMemorySpanExporter(), fakeClock());
const turn = { parent: tracer.startSpan("turn") };
const gateReturning = (verdict: GuardVerdict) => {
  const guard: IGuard = { check: async () => verdict };
  return inputGate(guard, tracer);
};

test("allow passes the original text through with no redactions", async () => {
  const result = await gateReturning({ action: "allow" })("hi", envelope, turn);
  expect(result).toEqual({ action: "allow", text: "hi", redactions: [] });
});

test("redact yields the redacted text and redactions", async () => {
  const redactions = [{ kind: "email", count: 1 }];
  const gate = gateReturning({ action: "redact", content: "[REDACTED:email]", redactions });
  expect(await gate("x", envelope, turn)).toEqual({
    action: "allow",
    text: "[REDACTED:email]",
    redactions,
  });
});

test("deny yields a deny with the reason", async () => {
  const result = await gateReturning({ action: "deny", reason: "too big" })("x", envelope, turn);
  expect(result).toEqual({ action: "deny", message: "too big" });
});
