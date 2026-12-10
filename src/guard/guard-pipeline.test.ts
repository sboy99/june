import { expect, test } from "bun:test";

import type { AuditEntry, Envelope, IAuditLog, IEventBus, JuneEvent } from "@june/core";
import { fakeClock, sha256Hex } from "@june/core";

import { GuardPipeline, PiiPatternCheck, SecretPatternCheck, SizeCapCheck } from "./index.ts";

const envelope: Envelope = { userId: "u", sessionId: "s", traceId: "t", principal: "user" };
const CANARY_KEY = "sk-canary0123456789abcdefghijklmnop";

function setup(maxChars = 100) {
  const entries: AuditEntry[] = [];
  const events: JuneEvent[] = [];
  const audit: IAuditLog = { append: async (entry) => void entries.push(entry) };
  const bus: IEventBus = {
    publish: async (event) => void events.push(event),
    subscribe: () => () => {},
  };
  const gate = new GuardPipeline(
    1,
    [new SizeCapCheck(maxChars), new SecretPatternCheck(), new PiiPatternCheck()],
    audit,
    bus,
    fakeClock(),
  );
  return { gate, entries, events };
}

test("each verdict is counted by gate and action", async () => {
  const counts: { name: string; labels: Readonly<Record<string, string>> | undefined }[] = [];
  const metrics = {
    counter: (name: string, labels?: Readonly<Record<string, string>>) =>
      void counts.push({ name, labels }),
    histogram() {},
  };
  const audit: IAuditLog = { append: async () => {} };
  const bus: IEventBus = { publish: async () => {}, subscribe: () => () => {} };
  const gate = new GuardPipeline(
    1,
    [new SizeCapCheck(60), new SecretPatternCheck()],
    audit,
    bus,
    fakeClock(),
    metrics,
  );

  await gate.check({ gate: 1, envelope, content: "hi" });
  await gate.check({ gate: 1, envelope, content: `key ${CANARY_KEY}` });
  await gate.check({ gate: 1, envelope, content: "x".repeat(61) });

  expect(counts.map((c) => c.labels)).toEqual([
    { gate: "1", verdict: "allow" },
    { gate: "1", verdict: "redact" },
    { gate: "1", verdict: "deny" },
  ]);
  expect(counts.every((c) => c.name === "gate.verdict")).toBe(true);
});

test("clean input is allowed and writes no audit row", async () => {
  const { gate, entries } = setup();
  expect(await gate.check({ gate: 1, envelope, content: "hi" })).toEqual({ action: "allow" });
  expect(entries).toEqual([]);
});

test("secrets and PII are redacted together with merged kinds and counts", async () => {
  const { gate } = setup(200);
  const verdict = await gate.check({ gate: 1, envelope, content: `${CANARY_KEY} mail me@x.io` });
  expect(verdict).toEqual({
    action: "redact",
    content: "[REDACTED:openai_key] mail [REDACTED:email]",
    redactions: [
      { kind: "openai_key", count: 1 },
      { kind: "email", count: 1 },
    ],
  });
});

test("a redaction writes one gate.redacted audit row holding a hash and no content", async () => {
  const { gate, entries } = setup(200);
  const content = `key ${CANARY_KEY}`;
  await gate.check({ gate: 1, envelope, content });
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({
    action: "gate.redacted",
    envelope,
    payloadHash: await sha256Hex(content),
  });
  expect(JSON.stringify(entries[0])).not.toContain("canary");
});

test("oversize input is denied, audited as gate.denied and published", async () => {
  const { gate, entries, events } = setup(5);
  const verdict = await gate.check({ gate: 1, envelope, content: "123456" });
  expect(verdict.action).toBe("deny");
  expect(entries.map((e) => e.action)).toEqual(["gate.denied"]);
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ type: "gate.denied", payload: { gate: 1 } });
});

test("a deny short-circuits before later checks redact", async () => {
  const { gate, entries } = setup(5);
  await gate.check({ gate: 1, envelope, content: CANARY_KEY });
  expect(entries.map((e) => e.action)).toEqual(["gate.denied"]);
});
