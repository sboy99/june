import { afterEach, expect, test } from "bun:test";

import { JuneDb } from "./june-db.ts";
import { SqliteLiveEventLog } from "./sqlite-live-event-log.ts";

const AT = "2026-01-01T00:00:00.000Z";
const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

function setup() {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  db.run(
    "INSERT INTO sessions(id, user_id, channel, created_at) VALUES ('s1', 'me', 'api', ?)",
    AT,
  );
  db.run(
    "INSERT INTO tool_calls(id, user_id, session_id, message_id, call_id, tool, args, verdict, trace_id, created_at) VALUES ('tc1', 'me', 's1', 'm', 'c', 'bash', '{}', 'ask', 't', ?)",
    AT,
  );
  const log = new SqliteLiveEventLog(db);
  const events = async (userId = "me"): Promise<Record<string, unknown>[]> =>
    (await log.after(userId, 0, 100)).map(({ type, payload }) => ({ type, ...payload }));
  return { db, log, events };
}

test("an ask logs its opening and its answer, a timeout reading as denied", async () => {
  const { db, events } = setup();

  db.run(
    "INSERT INTO approvals(id, user_id, session_id, tool_call_id, status, created_at) VALUES ('a1', 'me', 's1', 'tc1', 'pending', ?)",
    AT,
  );
  db.run("UPDATE approvals SET status = 'timed_out' WHERE id = 'a1'");

  const ask = { type: "approval_changed", approvalId: "a1", sessionId: "s1" };
  expect(await events()).toEqual([
    { ...ask, status: "pending" },
    { ...ask, status: "denied" },
  ]);
});

test("a Run logs its start and its end", async () => {
  const { db, events } = setup();

  db.run(
    "INSERT INTO runs(id, user_id, schedule_id, session_id, fire_time, status, started_at) VALUES ('r1', 'me', 'c1', 's1', ?, 'running', ?)",
    AT,
    AT,
  );
  db.run("UPDATE runs SET status = 'succeeded' WHERE id = 'r1'");

  const run = { type: "job_changed", scheduleId: "c1", runId: "r1", sessionId: "s1" };
  expect(await events()).toEqual([
    { ...run, status: "running" },
    { ...run, status: "succeeded" },
  ]);
});

test("a Schedule logs being created, changed and deleted, but not being written unchanged", async () => {
  const { db, events } = setup();

  db.run(
    "INSERT INTO schedules(id, user_id, cron, timezone, prompt, origin_session_id, status, next_run_at, created_at) VALUES ('c1', 'me', '0 7 * * *', 'UTC', 'p', 's1', 'active', ?, ?)",
    AT,
    AT,
  );
  db.run("UPDATE schedules SET status = 'active' WHERE id = 'c1'");
  for (const change of ["name = 'n'", "cron = '0 8 * * *'", "status = 'paused'"]) {
    db.run(`UPDATE schedules SET ${change} WHERE id = 'c1'`);
  }
  db.run("UPDATE schedules SET next_run_at = '2026-01-02T00:00:00.000Z' WHERE id = 'c1'");
  db.run("DELETE FROM schedules WHERE id = 'c1'");

  expect(await events()).toEqual(Array.from({ length: 6 }, () => ({ type: "schedule_changed" })));
});

test("a Memory logs being added, changed and removed, but not being recalled", async () => {
  const { db, events } = setup();

  db.run(
    "INSERT INTO memories(id, user_id, kind, content, importance, confidence, provenance, created_at) VALUES ('mem', 'me', 'semantic', 'tea', 1, 1, '{}', ?)",
    AT,
  );
  db.run("UPDATE memories SET last_recalled_at = ? WHERE id = 'mem'", AT);
  db.run("UPDATE memories SET superseded_by = 'other' WHERE id = 'mem'");
  db.run("DELETE FROM memories WHERE id = 'mem'");

  expect(await events()).toEqual(Array.from({ length: 3 }, () => ({ type: "memory_changed" })));
});

test("a stored message logs a warn when it is one, and else that its thread changed", async () => {
  const { db, events } = setup();

  for (const kind of ["chat", "scheduled_result", "warn", "error"]) {
    db.run(
      "INSERT INTO messages(id, session_id, user_id, role, kind, content, redactions, trace_id, created_at) VALUES (?, 's1', 'me', 'assistant', ?, 'x', '[]', 't', ?)",
      `m-${kind}`,
      kind,
      AT,
    );
  }

  const changed = { type: "message_changed", sessionId: "s1" };
  expect(await events()).toEqual([
    changed,
    changed,
    { type: "warn", sessionId: "s1", messageId: "m-warn", kind: "warn" },
    { type: "warn", sessionId: "s1", messageId: "m-error", kind: "error" },
  ]);
});

test("a tool call logs that its thread changed when its result is stored", async () => {
  const { db, events } = setup();

  db.run("UPDATE tool_calls SET ok = 1, output = 'done' WHERE id = 'tc1'");

  expect(await events()).toEqual([{ type: "message_changed", sessionId: "s1" }]);
});

test("reads a user's events after a position, and prunes the old ones without reusing positions", async () => {
  const { db, log } = setup();
  const add = (userId: string) =>
    db.run(
      "INSERT INTO memories(id, user_id, kind, content, importance, confidence, provenance, created_at) VALUES (?, ?, 'semantic', 'x', 1, 1, '{}', ?)",
      crypto.randomUUID(),
      userId,
      AT,
    );
  expect(await log.latest()).toBe(0);
  add("me");
  const first = await log.latest();
  add("you");
  add("me");

  expect(await log.after("me", first, 100)).toHaveLength(1);
  expect(await log.after("me", 0, 1)).toMatchObject([{ seq: first }]);

  const last = await log.latest();
  expect(await log.prune(Date.now() - 60_000)).toBe(0);
  expect(await log.prune(Date.now() + 60_000)).toBe(3);
  add("me");
  expect(await log.latest()).toBeGreaterThan(last);
});
