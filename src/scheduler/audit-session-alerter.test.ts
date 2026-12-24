import { expect, test } from "bun:test";

import { fakeClock } from "@june/core";
import type { AuditEntry, IAuditLog, RunAlert } from "@june/core";

import { type AlertSessions, AuditSessionAlerter } from "./audit-session-alerter.ts";

const ALERT: RunAlert = {
  userId: "u1",
  scheduleId: "sch1",
  runId: "run1",
  originSessionId: "origin",
  traceId: "trace1",
  severity: "error",
  summary: "Run failed: stopped on budget_steps. Denied tool calls: shell x2.",
};

function setup() {
  const audits: AuditEntry[] = [];
  const messages: { userId: string; sessionId: string; content: string; kind?: string }[] = [];
  const audit: IAuditLog = { append: async (entry) => void audits.push(entry) };
  const sessions: AlertSessions = {
    appendAssistant: async (userId, sessionId, message) => {
      messages.push({
        userId,
        sessionId,
        content: message.content,
        ...(message.kind ? { kind: message.kind } : {}),
      });
    },
  };
  return {
    audits,
    messages,
    alerter: new AuditSessionAlerter({
      audit,
      sessions,
      clock: fakeClock(Date.parse("2026-03-01T10:00:00Z")),
    }),
  };
}

test("an alert is one audit row and one assistant message in the origin Session", async () => {
  const { alerter, audits, messages } = setup();

  await alerter.alert(ALERT);

  expect(messages).toEqual([
    { userId: "u1", sessionId: "origin", content: ALERT.summary, kind: "error" },
  ]);
  expect(audits).toHaveLength(1);
  expect(audits[0]).toMatchObject({
    action: "run.alerted",
    envelope: { userId: "u1", sessionId: "origin", traceId: "trace1", principal: "scheduler" },
    occurredAt: "2026-03-01T10:00:00.000Z",
  });
  expect(audits[0]!.payloadHash).toMatch(/^[0-9a-f]{64}$/);
});

test("a warning alert is stored as a warn message", async () => {
  const { alerter, messages } = setup();

  await alerter.alert({ ...ALERT, severity: "warn" });

  expect(messages.map((message) => message.kind)).toEqual(["warn"]);
});
