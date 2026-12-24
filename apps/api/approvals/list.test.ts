import { afterEach, beforeEach, expect, test } from "bun:test";

import { approvalListSchema } from "@june/contracts/approvals";
import { FakeModelGateway } from "@june/gateway";
import { JuneDb } from "@june/store";

import { createEvalApp } from "../../../evals/support/eval-app.ts";

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

const at = (second: number) => `2026-01-01T00:00:${String(second).padStart(2, "0")}.000Z`;

function ask(id: string, userId: string, sessionId: string, status: string, second: number) {
  db.run(
    "INSERT OR IGNORE INTO sessions(id, user_id, channel, created_at) VALUES (?, ?, 'api', ?)",
    sessionId,
    userId,
    at(0),
  );
  db.run(
    "INSERT INTO tool_calls(id, user_id, session_id, message_id, call_id, tool, args, verdict, trace_id, created_at) VALUES (?, ?, ?, 'm', ?, 'shell', '{\"command\":\"ls\"}', 'ask', 't', ?)",
    `tc-${id}`,
    userId,
    sessionId,
    `call-${id}`,
    at(second),
  );
  db.run(
    "INSERT INTO approvals(id, user_id, session_id, tool_call_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    id,
    userId,
    sessionId,
    `tc-${id}`,
    status,
    at(second),
  );
}

async function setup() {
  const { app } = await createEvalApp({ db, userId: "me", gateway: FakeModelGateway.steps([]) });
  ask("late", "me", "s1", "pending", 3);
  ask("early", "me", "s2", "pending", 1);
  ask("old", "me", "s1", "timed_out", 2);
  ask("theirs", "you", "s9", "pending", 1);
  const ids = async (query = "") => {
    const response = await app.request(`/approvals${query}`);
    return approvalListSchema.parse(await response.json()).map((approval) => approval.id as string);
  };
  return { app, ids };
}

test("lists the user's asks oldest first, each with its call", async () => {
  const { app } = await setup();

  const response = await app.request("/approvals?status=pending&sessionId=s1");

  expect(await response.json()).toEqual([
    {
      id: "late",
      sessionId: "s1",
      callId: "call-late",
      tool: "shell",
      args: { command: "ls" },
      verb: "Run",
      target: "ls",
      scope: "(in the sandbox)",
      status: "pending",
      createdAt: at(3),
    },
  ]);
});

test("narrows by status, an ask that timed out counting as denied", async () => {
  const { ids } = await setup();

  expect(await ids()).toEqual(["early", "old", "late"]);
  expect(await ids("?status=pending")).toEqual(["early", "late"]);
  expect(await ids("?status=denied")).toEqual(["old"]);
});

test("rejects an unknown status and an empty sessionId", async () => {
  const { app } = await setup();

  expect((await app.request("/approvals?status=timed_out")).status).toBe(400);
  expect((await app.request("/approvals?sessionId=")).status).toBe(400);
});

test("holds the newest hundred at most", async () => {
  const { ids } = await setup();
  for (let n = 0; n < 100; n += 1) ask(`n${n}`, "me", "s3", "pending", 10);

  const listed = await ids("?status=pending");

  expect(listed).toHaveLength(100);
  expect(listed).not.toContain("early");
  expect(listed.at(-1)).toBe("n99");
});
