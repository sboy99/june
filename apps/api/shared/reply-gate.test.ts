import { expect, test } from "bun:test";

import { fakeClock } from "@june/core";
import type { AuditEntry, Envelope, IAuditLog, IEventBus, LoopEvent, Redaction } from "@june/core";
import { GuardDeniedError } from "@june/errors";
import { GuardPipeline, SecretPatternCheck, StreamGuard } from "@june/guard";
import { InMemorySpanExporter, Tracer } from "@june/obs";
import { ReplyBlockedError } from "@june/turn";

import { replyGate } from "./gates.ts";

const envelope: Envelope = { userId: "u", sessionId: "s", traceId: "t", principal: "user" };
const CANARY = "sk-canary0123456789abcdefghijklmnop";
const PEM = `-----BEGIN PRIVATE KEY-----\n${"QUJD".repeat(60)}\n-----END PRIVATE KEY-----`;

function setup(append?: IAuditLog["append"]) {
  const entries: AuditEntry[] = [];
  const audit: IAuditLog = { append: append ?? (async (entry) => void entries.push(entry)) };
  const bus: IEventBus = { publish: async () => {}, subscribe: () => () => {} };
  const exporter = new InMemorySpanExporter();
  const tracer = new Tracer(exporter, fakeClock());
  const gate = replyGate(
    new StreamGuard(new GuardPipeline(4, [new SecretPatternCheck()], audit, bus, fakeClock())),
    tracer,
  );
  const root = tracer.startSpan("turn");
  const redactions: Redaction[] = [];
  const turn = {
    parent: root,
    onRedactions: (r: readonly Redaction[]) => void redactions.push(...r),
  };
  return { gate, entries, exporter, turn, root, redactions };
}

async function* deltas(text: string, size: number): AsyncGenerator<LoopEvent> {
  for (let i = 0; i < text.length; i += size)
    yield { type: "delta", text: text.slice(i, i + size) };
}

test("replyGate redacts a split canary and records a gate4 span as a child of the turn span", async () => {
  const { gate, exporter, turn, root, redactions } = setup();
  let text = "";
  for await (const chunk of gate(deltas(`a ${CANARY} b`, 3), envelope, turn)) {
    if (chunk.type === "delta") text += chunk.text;
  }
  expect(text).toBe("a [REDACTED:openai_key] b");
  expect(exporter.spans.map((s) => s.name)).toEqual(["gate4"]);
  expect(exporter.spans[0]?.traceId).toBe(root.traceId);
  expect(exporter.spans[0]?.parentSpanId).toBe(root.spanId);
  expect(redactions).toEqual([{ kind: "openai_key", count: 1 }]);
});

test("replyGate turns a cut stream into ReplyBlockedError and audits it", async () => {
  const { gate, entries, exporter, turn } = setup();
  const drain = async () => {
    for await (const chunk of gate(deltas(PEM, 10), envelope, turn)) void chunk;
  };

  const error = await drain().catch((e: unknown) => e);

  expect(error).toBeInstanceOf(ReplyBlockedError);
  expect(error).toBeInstanceOf(GuardDeniedError);
  expect(entries.map((e) => e.action)).toEqual(["gate.denied"]);
  expect(exporter.spans[0]?.status.code).toBe("error");
  expect(exporter.spans[0]?.attributes["gate4.verdict"]).toBe("deny");
});

async function* failing(text: string): AsyncGenerator<LoopEvent> {
  if (text) yield* deltas(text, 10);
  throw new Error("model down");
}

const drain = async (stream: AsyncIterable<LoopEvent>) => {
  for await (const chunk of stream) void chunk;
};

test("a reply that fails before any text has no Gate 4 verdict", async () => {
  const { gate, exporter, turn } = setup();

  await expect(drain(gate(failing(""), envelope, turn))).rejects.toThrow("model down");

  expect(exporter.spans[0]?.status.code).toBe("error");
  expect(exporter.spans[0]?.attributes).not.toHaveProperty(["gate4.verdict"]);
});

test("a reply whose redaction cannot be audited has no Gate 4 verdict", async () => {
  const { gate, exporter, turn } = setup(async () => {
    throw new Error("audit down");
  });

  await expect(drain(gate(deltas(`a ${CANARY} b`, 3), envelope, turn))).rejects.toThrow(
    "audit down",
  );

  expect(exporter.spans[0]?.attributes).not.toHaveProperty(["gate4.verdict"]);
});

test("a reply that fails after a redaction still says redact", async () => {
  const { gate, exporter, turn } = setup();

  const stream = gate(failing(`${CANARY} ${"x".repeat(200)}`), envelope, turn);
  await expect(drain(stream)).rejects.toThrow("model down");

  expect(exporter.spans[0]?.attributes["gate4.verdict"]).toBe("redact");
});

test("a cancelled reply still says what Gate 4 redacted before the cut", async () => {
  const { gate, exporter, turn } = setup();

  let text = "";
  for await (const chunk of gate(deltas(`${CANARY} ${"x".repeat(200)}`, 10), envelope, turn)) {
    if (chunk.type === "delta") text += chunk.text;
    if (text.includes("[REDACTED:openai_key]")) break;
  }

  expect(text.length).toBeLessThan(200);
  expect(exporter.spans[0]?.attributes["gate4.verdict"]).toBe("redact");
});
