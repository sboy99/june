import { afterEach, expect, test } from "bun:test";

import { JuneDb } from "./june-db.ts";
import {
  conversationDataSource,
  inboundDataSource,
  jobDataSource,
  learningDataSource,
  scheduleDataSource,
  skillDataSource,
  toolCallDataSource,
} from "./sqlite-user-data-sources.ts";

const AT = "2026-01-01T00:00:00.000Z";
const dbs: JuneDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

function seededDb(): JuneDb {
  const db = JuneDb.open(":memory:");
  dbs.push(db);
  for (const u of ["me", "you"]) {
    db.run("INSERT INTO users(id, created_at) VALUES (?, ?)", u, AT);
    db.run(
      "INSERT INTO sessions(id, user_id, channel, created_at) VALUES (?, ?, 'api', ?)",
      `s-${u}`,
      u,
      AT,
    );
    db.run(
      "INSERT INTO messages(id, session_id, user_id, role, content, redactions, trace_id, created_at) VALUES (?, ?, ?, 'user', ?, '[]', 't', ?)",
      `m-${u}`,
      `s-${u}`,
      u,
      `hello from ${u}`,
      AT,
    );
    db.run(
      "INSERT INTO tool_calls(id, user_id, session_id, message_id, call_id, tool, args, verdict, trace_id, created_at) VALUES (?, ?, ?, 'm', 'c', 'bash', '{}', 'allow', 't', ?)",
      `tc-${u}`,
      u,
      `s-${u}`,
      AT,
    );
    db.run(
      "INSERT INTO approvals(id, user_id, session_id, tool_call_id, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)",
      `a-${u}`,
      u,
      `s-${u}`,
      `tc-${u}`,
      AT,
    );
    db.run(
      "INSERT INTO jobs(id, kind, payload, run_at, created_at, updated_at) VALUES (?, 'memory.extract', ?, 0, 0, 0)",
      `j-${u}`,
      JSON.stringify({ userId: u }),
    );
    db.run(
      "INSERT INTO session_summaries(session_id, user_id, through_turn_id, content, updated_at) VALUES (?, ?, ?, ?, ?)",
      `s-${u}`,
      u,
      `m-${u}`,
      `summary of ${u}`,
      AT,
    );
    db.run(
      "INSERT INTO api_tokens(id, user_id, token_hash, created_at) VALUES (?, ?, ?, ?)",
      `tok-${u}`,
      u,
      `hash-${u}`,
      AT,
    );
  }
  db.run(
    "INSERT INTO jobs(id, kind, payload, run_at, created_at, updated_at) VALUES ('reindex', 'memory.reindex', '{\"version\":\"v\"}', 0, 0, 0)",
  );
  return db;
}

test("a source exports only the user's rows and deletes only them, in foreign-key order", async () => {
  const db = seededDb();
  const toolCalls = toolCallDataSource(db);

  expect(await toolCalls.export("me")).toMatchObject({
    approvals: [{ id: "a-me" }],
    tool_calls: [{ id: "tc-me" }],
  });
  expect(await toolCalls.delete("me")).toBe(2);

  expect(db.rows("tool_calls").map((r) => r.id)).toEqual(["tc-you"]);
  expect(db.rows("approvals").map((r) => r.id)).toEqual(["a-you"]);
});

test("the conversation source deletes messages, sessions and the user row last, after the sources that point at sessions", async () => {
  await expect(conversationDataSource(seededDb()).delete("me")).rejects.toThrow(/FOREIGN KEY/);
  const db = seededDb();

  await toolCallDataSource(db).delete("me");
  // The seeded message and ask are in the change log too: deleted with the user, but not counted.
  expect(db.rows("live_events").filter((r) => r.user_id === "me")).not.toEqual([]);
  expect(await conversationDataSource(db).delete("me")).toBe(4);

  expect(db.rows("messages").map((r) => r.id)).toEqual(["m-you"]);
  expect(db.rows("session_summaries").map((r) => r.user_id)).toEqual(["you"]);
  expect(db.rows("users").map((r) => r.id)).toEqual(["you"]);
  expect(db.rows("live_events").map((r) => r.user_id)).toEqual(["you", "you"]);
});

test("the conversation source exports the user's Session summary and not another user's", async () => {
  const db = seededDb();

  const exported = await conversationDataSource(db).export("me");

  expect(exported).toMatchObject({
    session_summaries: [{ sessionId: "s-me", content: "summary of me" }],
  });
  expect(JSON.stringify(exported)).not.toContain("summary of you");
});

test("jobs are matched by the userId in their payload, and a job that names no user is left alone", async () => {
  const db = seededDb();

  expect(await jobDataSource(db).export("me")).toMatchObject({ jobs: [{ id: "j-me" }] });
  expect(await jobDataSource(db).delete("me")).toBe(1);

  expect(db.rows("jobs").map((r) => r.id)).toEqual(["j-you", "reindex"]);
});

test("deleting API tokens revokes them, and the export never carries a token hash", async () => {
  const db = seededDb();
  const inbound = inboundDataSource(db);

  expect(JSON.stringify(await inbound.export("me"))).not.toContain("hash-me");
  expect(await inbound.delete("me")).toBe(1);

  expect(db.rows("api_tokens").map((r) => r.user_id)).toEqual(["you"]);
});

test("every source claims the tables it touches by name", () => {
  const db = seededDb();

  expect(toolCallDataSource(db).tables).toEqual(["approvals", "tool_calls"]);
  expect(scheduleDataSource(db).tables).toEqual(["runs", "schedules"]);
  expect(learningDataSource(db).tables).toEqual(["feedback", "affect", "reflection_runs"]);
  expect(skillDataSource(db).tables).toEqual(["skill_injections", "skill_versions", "skills"]);
  expect(inboundDataSource(db).tables).toEqual(["idempotency_keys", "api_tokens"]);
  expect(conversationDataSource(db).tables).toEqual([
    "messages",
    "session_summaries",
    "live_events",
    "sessions",
    "users",
  ]);
});
