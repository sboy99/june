import { expect, test } from "bun:test";

import type { Envelope, GuardVerdict, IGuard } from "@june/core";

import { inputGate } from "./gates.ts";

const envelope: Envelope = { userId: "u", sessionId: "s", traceId: "t", principal: "user" };
const guardReturning = (verdict: GuardVerdict): IGuard => ({ check: async () => verdict });

test("allow passes the original text through with no redactions", async () => {
  const result = await inputGate(guardReturning({ action: "allow" }))("hi", envelope);
  expect(result).toEqual({ action: "allow", text: "hi", redactions: [] });
});

test("redact yields the redacted text and redactions", async () => {
  const redactions = [{ kind: "email", count: 1 }];
  const gate = inputGate(
    guardReturning({ action: "redact", content: "[REDACTED:email]", redactions }),
  );
  expect(await gate("x", envelope)).toEqual({
    action: "allow",
    text: "[REDACTED:email]",
    redactions,
  });
});

test("deny yields a deny with the reason", async () => {
  const result = await inputGate(guardReturning({ action: "deny", reason: "too big" }))(
    "x",
    envelope,
  );
  expect(result).toEqual({ action: "deny", message: "too big" });
});
