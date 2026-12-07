import { expect, test } from "bun:test";
import type { AuditEntry, Chunk, Envelope, IAuditLog, IEventBus } from "@june/core";
import { GuardPipeline, SecretPatternCheck, StreamGuard } from "@june/guard";
import { InMemorySpanExporter, Tracer } from "@june/obs";
import { replyGate } from "./gates.ts";
import { TurnFailure } from "./turn.ts";

const envelope: Envelope = { userId: "u", sessionId: "s", traceId: "t", principal: "user" };
const CANARY = "sk-canary0123456789abcdefghijklmnop";
const PEM = `-----BEGIN PRIVATE KEY-----\n${"QUJD".repeat(60)}\n-----END PRIVATE KEY-----`;

function setup() {
  const entries: AuditEntry[] = [];
  const audit: IAuditLog = { append: async (entry) => void entries.push(entry) };
  const bus: IEventBus = { publish: async () => {}, subscribe: () => () => {} };
  const exporter = new InMemorySpanExporter();
  const gate = replyGate(
    new StreamGuard(new GuardPipeline(4, [new SecretPatternCheck()], audit, bus)),
    new Tracer(exporter),
  );
  return { gate, entries, exporter };
}

async function* deltas(text: string, size: number): AsyncGenerator<Chunk> {
  for (let i = 0; i < text.length; i += size) yield { type: "delta", text: text.slice(i, i + size) };
}

test("replyGate redacts a split canary and records a gate4 span in the turn's trace", async () => {
  const { gate, exporter } = setup();
  let text = "";
  for await (const chunk of gate(deltas(`a ${CANARY} b`, 3), envelope)) {
    if (chunk.type === "delta") text += chunk.text;
  }
  expect(text).toBe("a [REDACTED:openai_key] b");
  expect(exporter.spans.map((s) => s.name)).toEqual(["gate4"]);
  expect(exporter.spans[0]?.traceId).toBe("t");
});

test("replyGate turns a cut stream into TurnFailure gate4_blocked and audits it", async () => {
  const { gate, entries, exporter } = setup();
  const drain = async () => {
    for await (const chunk of gate(deltas(PEM, 10), envelope)) void chunk;
  };

  const error = await drain().catch((e: unknown) => e);

  expect(error).toBeInstanceOf(TurnFailure);
  expect((error as TurnFailure).code).toBe("gate4_blocked");
  expect(entries.map((e) => e.action)).toEqual(["gate.denied"]);
  expect(exporter.spans[0]?.status.code).toBe("error");
});
