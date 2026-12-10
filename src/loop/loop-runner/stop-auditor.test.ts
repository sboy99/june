import { expect, test } from "bun:test";

import { fakeClock, sha256Hex } from "@june/core";
import type { Envelope, IAuditLog } from "@june/core";

import { StopAuditor } from "./stop-auditor.ts";

test("record appends a loop.stopped row holding only the hash of the reason", async () => {
  const rows: Parameters<IAuditLog["append"]>[0][] = [];
  const audit = { append: async (row) => void rows.push(row) } as IAuditLog;
  const envelope = { traceId: "t" } as Envelope;

  await new StopAuditor(audit, fakeClock(0)).record(envelope, "budget_cost");

  expect(rows).toEqual([
    {
      envelope,
      action: "loop.stopped",
      payloadHash: await sha256Hex("budget_cost"),
      occurredAt: new Date(0).toISOString(),
    },
  ]);
});
