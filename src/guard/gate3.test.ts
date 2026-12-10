import { expect, test } from "bun:test";

import { fakeClock } from "@june/core";
import type {
  AuditEntry,
  Envelope,
  IAuditLog,
  IEventBus,
  JuneEvent,
  MemoryOp,
  NewMemory,
  Provenance,
} from "@june/core";

import {
  EmptyMemoryCheck,
  GuardPipeline,
  PiiPatternCheck,
  ProvenanceCheck,
  SecretPatternCheck,
  SizeCapCheck,
} from "./index.ts";

const envelope: Envelope = { userId: "u", sessionId: "s", traceId: "t", principal: "user" };
const fromTurn: Provenance = { source: "extraction", turnId: "turn1", traceId: "t" };
const MAX_CHARS = 200;

function setup() {
  const entries: AuditEntry[] = [];
  const events: JuneEvent[] = [];
  const audit: IAuditLog = { append: async (entry) => void entries.push(entry) };
  const bus: IEventBus = {
    publish: async (event) => void events.push(event),
    subscribe: () => () => {},
  };
  const gate = new GuardPipeline(
    3,
    [
      new SizeCapCheck(MAX_CHARS),
      new SecretPatternCheck(),
      new PiiPatternCheck(),
      new ProvenanceCheck(),
      new EmptyMemoryCheck(),
    ],
    audit,
    bus,
    fakeClock(),
  );
  const check = (memoryOp: MemoryOp) =>
    gate.check({
      gate: 3,
      envelope,
      content: memoryOp.op === "forget" ? "" : memoryOp.memory.content,
      memoryOp,
    });
  return { check, entries, events };
}

const memory = (content: string, provenance: Provenance = fromTurn): NewMemory => ({
  kind: "semantic",
  content,
  importance: 0.5,
  confidence: 0.9,
  provenance,
});
const add = (content: string, provenance?: Provenance): MemoryOp => ({
  op: "add",
  memory: memory(content, provenance),
});

test("a Memory with full Provenance is allowed", async () => {
  const { check } = setup();
  expect(await check(add("likes green tea"))).toEqual({ action: "allow" });
});

test.each([
  ["no source", { source: "" as Provenance["source"], turnId: "turn1", traceId: "t" }],
  [
    "an unknown source",
    { source: "rumour" as Provenance["source"], turnId: "turn1", traceId: "t" },
  ],
  ["no trace id", { source: "user" as const, turnId: null, traceId: "" }],
  [
    "an extraction without a Turn id",
    { source: "extraction" as const, turnId: null, traceId: "t" },
  ],
])("a write with %s is denied", async (_, provenance) => {
  const { check } = setup();
  expect(await check(add("likes green tea", provenance))).toMatchObject({ action: "deny" });
});

test("a user write needs no Turn id", async () => {
  const { check } = setup();
  expect(
    await check(add("likes green tea", { source: "user", turnId: null, traceId: "t" })),
  ).toEqual({ action: "allow" });
});

const reflected = (overrides: Partial<Provenance> = {}): Provenance => ({
  source: "reflection",
  turnId: null,
  traceId: "t",
  reflectionRunId: "run1",
  supportingTurnIds: ["turn1", "turn2"],
  ...overrides,
});

test("a Reflection write with its run id and supporting Turns is allowed without a single Turn id", async () => {
  const { check } = setup();
  expect(await check(add("prefers short answers", reflected()))).toEqual({ action: "allow" });
});

test.each([
  ["no supporting Turns", reflected({ supportingTurnIds: [] })],
  ["supporting Turns missing", reflected({ supportingTurnIds: undefined })],
  ["no run id", reflected({ reflectionRunId: null })],
])("a Reflection write with %s is denied", async (_, provenance) => {
  const { check } = setup();
  expect(await check(add("prefers short answers", provenance))).toMatchObject({ action: "deny" });
});

test("a Reflection Forget needs supporting Turns too", async () => {
  const { check } = setup();
  const forget = (provenance: Provenance): MemoryOp => ({
    op: "forget",
    targetId: "m1",
    provenance,
  });
  expect(await check(forget(reflected()))).toEqual({ action: "allow" });
  expect(await check(forget(reflected({ supportingTurnIds: [] })))).toMatchObject({
    action: "deny",
  });
});

test("a Forget is checked on its own Provenance and has no content to deny", async () => {
  const { check } = setup();
  const forget = (provenance: Provenance): MemoryOp => ({
    op: "forget",
    targetId: "m1",
    provenance,
  });
  expect(await check(forget({ source: "user", turnId: null, traceId: "t" }))).toEqual({
    action: "allow",
  });
  expect(await check(forget({ source: "user", turnId: null, traceId: "" }))).toMatchObject({
    action: "deny",
  });
});

test("secrets, emails, cards and phones are redacted", async () => {
  const { check } = setup();
  const raw = ["a@b.co", "sk-abcdefghijklmnopqrstuvwx", "4111 1111 1111 1111", "+1 415 555 0100"];
  const verdict = await check(add(`likes tea; ${raw.join(" and ")}`));
  if (verdict.action !== "redact") throw new Error("expected redact");
  expect(verdict.content.startsWith("likes tea; ")).toBe(true);
  for (const value of raw) expect(verdict.content).not.toContain(value);
  expect(verdict.redactions.map((r) => r.kind).sort()).toEqual([
    "card",
    "email",
    "openai_key",
    "phone",
  ]);
});

test.each([
  ["[blank]", "   "],
  ["[only a secret]", "sk-abcdefghijklmnopqrstuvwx"],
  ["[only PII]", " a@b.co, a@b.co "],
])("content empty after redaction is denied: %s", async (_, content) => {
  const { check } = setup();
  expect(await check(add(content))).toMatchObject({ action: "deny" });
});

test("content over the size cap is denied", async () => {
  const { check } = setup();
  expect(await check(add("x".repeat(MAX_CHARS + 1)))).toMatchObject({ action: "deny" });
});

test("a Gate 3 input without a Memory op is denied", async () => {
  const { entries } = setup();
  const gate = new GuardPipeline(
    3,
    [new ProvenanceCheck()],
    { append: async (e) => void entries.push(e) },
    {
      publish: async () => {},
      subscribe: () => () => {},
    },
    fakeClock(),
  );
  expect(await gate.check({ gate: 3, envelope, content: "x" })).toMatchObject({ action: "deny" });
});

test("Gate 3 leaves the audit and events to the Memory writer", async () => {
  const { check, entries, events } = setup();
  await check(add("a@b.co likes tea"));
  await check(add("likes tea", { source: "extraction", turnId: null, traceId: "t" }));
  expect(entries).toEqual([]);
  expect(events).toEqual([]);
});
