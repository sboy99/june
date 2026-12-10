import { expect, test } from "bun:test";

import type { AuditEntry, Envelope, JuneEvent, MemoryOp } from "@june/core";

import { OpAnnouncer } from "./op-announcer.ts";
import type { Outcome } from "./types.ts";

const envelope: Envelope = { userId: "u1", sessionId: "s", traceId: "t", principal: "user" };
const NOW = "2026-01-01T00:00:00.000Z";
const op: MemoryOp = {
  op: "forget",
  targetId: "m1",
  provenance: { source: "user", turnId: null, traceId: "t" },
};

function setup() {
  const audits: AuditEntry[] = [];
  const events: JuneEvent[] = [];
  const sut = new OpAnnouncer({ append: async (e) => void audits.push(e) }, {
    publish: async (e: JuneEvent) => void events.push(e),
    subscribe: () => () => {},
  } as never);
  return { sut, audits, events };
}

test("audits and publishes memory.forgotten for a forgotten Memory", async () => {
  const { sut, audits, events } = setup();
  const outcome: Outcome = {
    result: { status: "forgotten", memoryId: "m1" },
    memoryId: "m1",
    contentHash: "h",
  };

  await sut.announce(op, outcome, envelope, NOW);

  expect(audits).toHaveLength(1);
  expect(audits[0]).toMatchObject({ action: "memory.forgotten", occurredAt: NOW });
  expect(events).toEqual([
    { type: "memory.forgotten", envelope, occurredAt: NOW, payload: { memoryId: "m1" } },
  ]);
});

test("audits a denied op without publishing an event", async () => {
  const { sut, audits, events } = setup();
  const outcome: Outcome = {
    result: { status: "denied", reason: "no" },
    memoryId: null,
    contentHash: null,
  };

  await sut.announce(op, outcome, envelope, NOW);

  expect(audits[0]).toMatchObject({ action: "memory.denied" });
  expect(events).toHaveLength(0);
});

test("audit rows carry a hash and never the reason or content", async () => {
  const { sut, audits } = setup();
  const outcome: Outcome = {
    result: { status: "denied", reason: "secret reason" },
    memoryId: null,
    contentHash: null,
  };

  await sut.announce(op, outcome, envelope, NOW);

  expect(audits[0]?.payloadHash).toMatch(/^[0-9a-f]{64}$/);
  expect(JSON.stringify(audits[0])).not.toContain("secret reason");
});
