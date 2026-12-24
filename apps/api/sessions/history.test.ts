import { afterEach, beforeEach, expect, test } from "bun:test";

import type { Channel } from "@june/core";
import { FakeModelGateway } from "@june/gateway";
import {
  JuneDb,
  SqliteMessageRepository,
  SqliteSessionRepository,
  SqliteToolCallRepository,
} from "@june/store";

import { createEvalApp } from "../../../evals/support/eval-app.ts";

const USER_ID = "me";
const at = (minute: number): string => `2030-01-01T08:${String(minute).padStart(2, "0")}:00.000Z`;

let db: JuneDb;
beforeEach(() => {
  db = JuneDb.open(":memory:");
});
afterEach(() => db.close());

async function setup() {
  const { app } = await createEvalApp({
    db,
    userId: USER_ID,
    gateway: FakeModelGateway.steps([]),
  });
  const sessions = new SqliteSessionRepository(db);
  const messages = new SqliteMessageRepository(db);

  const addSession = (id: string, minute: number, channel: Channel = "api", userId = USER_ID) =>
    sessions.insert({ id, userId, channel, createdAt: at(minute) });

  const addMessage = (
    id: string,
    sessionId: string,
    role: "user" | "assistant",
    minute: number,
    content = id,
    traceId = `trace-${id}`,
  ) =>
    messages.insert({
      id,
      sessionId,
      userId: USER_ID,
      role,
      kind: "chat",
      content,
      redactions: [],
      partial: false,
      traceId,
      createdAt: at(minute),
    });

  const toolCalls = new SqliteToolCallRepository(db);
  const addCall = (id: string, sessionId: string, turnId: string, parentId: string | null = null) =>
    toolCalls.insert({
      id,
      userId: USER_ID,
      sessionId,
      messageId: turnId,
      parentToolCallId: parentId,
      callId: `call-${id}`,
      tool: "files.read",
      args: { path: id },
      verdict: "allow",
      ok: true,
      output: "text",
      costUsd: 0,
      traceId: "tr",
      createdAt: at(30),
    });

  const get = async (path: string) => {
    const res = await app.request(path);
    return { status: res.status, body: (await res.json()) as any };
  };

  return { app, addSession, addMessage, addCall, get };
}

test("lists Sessions by last activity, titled from the first user message", async () => {
  const { addSession, addMessage, get } = await setup();
  await addSession("old", 1);
  await addMessage("m1", "old", "user", 2, "  Route to\nthe depot  ");
  await addMessage("m2", "old", "assistant", 3);
  await addMessage("m3", "old", "user", 9, "a later question");
  await addSession("empty", 5);

  const { status, body } = await get("/sessions");

  expect(status).toBe(200);
  expect(body).toEqual({
    items: [
      { id: "old", title: "Route to the depot", lastActivityAt: at(9) },
      { id: "empty", title: "Untitled", lastActivityAt: at(5) },
    ],
    nextCursor: null,
  });
});

test("a long first message is cut to a short title", async () => {
  const { addSession, addMessage, get } = await setup();
  await addSession("s", 1);
  await addMessage("m1", "s", "user", 2, "x".repeat(200));

  const { body } = await get("/sessions");

  expect(body.items[0].title).toBe(`${"x".repeat(79)}…`);
});

test("another user's Sessions and Run Sessions are not listed", async () => {
  const { addSession, get } = await setup();
  await addSession("mine", 1, "cli");
  await addSession("run", 2, "scheduler");
  await addSession("theirs", 3, "api", "someone-else");

  const { body } = await get("/sessions");

  expect(body.items.map((s: { id: string }) => s.id)).toEqual(["mine"]);
});

/** `[message id, its call ids]` for each item, in order. */
const shown = (body: any): Array<[string, string[]]> =>
  body.items.map((m: any) => [m.id, m.toolCalls.map((c: any) => c.callId)]);

test("pages through Sessions with the cursor, ties in last activity included", async () => {
  const { addSession, get } = await setup();
  await addSession("a", 1);
  await addSession("b", 2);
  await addSession("c", 2);

  const first = await get("/sessions?limit=2");
  const second = await get(`/sessions?limit=2&cursor=${first.body.nextCursor}`);

  expect(first.body.items.map((s: any) => s.id)).toEqual(["c", "b"]);
  expect(second.body.items.map((s: any) => s.id)).toEqual(["a"]);
  expect(second.body.nextCursor).toBeNull();
});

test("a page holds 50 Sessions by default and never more than 100", async () => {
  const { addSession, get } = await setup();
  for (let n = 0; n < 101; n += 1) await addSession(`s${n}`, 1);

  const byDefault = await get("/sessions");
  const overMax = await get("/sessions?limit=500");

  expect(byDefault.body.items).toHaveLength(50);
  expect(overMax.body.items).toHaveLength(100);
});

test("a limit or cursor that is not valid is a 400", async () => {
  const { addSession, addMessage, get } = await setup();
  await addSession("s", 1);
  await addSession("other", 1);
  await addMessage("elsewhere", "other", "user", 2);

  for (const path of [
    "/sessions?limit=0",
    "/sessions?limit=two",
    "/sessions?cursor=nope",
    "/sessions/s/messages?limit=-1",
    "/sessions/s/messages?cursor=nope",
    "/sessions/s/messages?cursor=elsewhere",
  ]) {
    const { status, body } = await get(path);
    expect([path, status]).toEqual([path, 400]);
    expect(typeof body.error).toBe("string");
  }
});

test("pages through a Session's messages newest first", async () => {
  const { addSession, addMessage, get } = await setup();
  await addSession("s", 1);
  await addMessage("m1", "s", "user", 2);
  // Stored in the same millisecond: the one stored later is the newer.
  await addMessage("m2", "s", "assistant", 2);
  await addMessage("m3", "s", "user", 4);

  const first = await get("/sessions/s/messages?limit=2");
  const second = await get(`/sessions/s/messages?limit=2&cursor=${first.body.nextCursor}`);

  expect(shown(first.body).map(([id]) => id)).toEqual(["m3", "m2"]);
  expect(second.body).toEqual({
    items: [
      {
        id: "m1",
        sessionId: "s",
        role: "user",
        kind: "chat",
        content: "m1",
        partial: false,
        traceId: "trace-m1",
        createdAt: at(2),
        toolCalls: [],
      },
    ],
    nextCursor: null,
  });
});

test("a Turn's calls are on its reply, even when two Turns overlap or straddle pages", async () => {
  const { addSession, addMessage, addCall, get } = await setup();
  await addSession("s", 1);
  await addMessage("u1", "s", "user", 2, "one", "t1");
  await addMessage("u2", "s", "user", 3, "two", "t2");
  await addMessage("r2", "s", "assistant", 4, "re two", "t2");
  await addMessage("r1", "s", "assistant", 5, "re one", "t1");
  await addCall("p", "s", "u1");
  await addCall("q", "s", "u2");

  const first = await get("/sessions/s/messages?limit=2");
  const second = await get(`/sessions/s/messages?cursor=${first.body.nextCursor}`);

  expect(shown(first.body)).toEqual([
    ["r1", ["call-p"]],
    ["r2", ["call-q"]],
  ]);
  expect(shown(second.body)).toEqual([
    ["u2", []],
    ["u1", []],
  ]);
});

test("a Turn with no reply shows its calls on the user message, sub-agent calls with their parent", async () => {
  const { addSession, addMessage, addCall, get } = await setup();
  await addSession("s", 1);
  await addMessage("u1", "s", "user", 2);
  await addCall("parent", "s", "u1");
  await addCall("child", "s", "u1", "parent");

  const { body } = await get("/sessions/s/messages");

  expect(body.items[0].toolCalls).toEqual([
    {
      callId: "call-parent",
      parentCallId: null,
      tool: "files.read",
      args: { path: "parent" },
      verdict: "allow",
      ok: true,
      output: "text",
    },
    expect.objectContaining({ callId: "call-child", parentCallId: "call-parent" }),
  ]);
});

test("an unknown Session and another user's are the same 404", async () => {
  const { addSession, get } = await setup();
  await addSession("theirs", 1, "api", "someone-else");

  for (const id of ["theirs", "nope"]) {
    const { status, body } = await get(`/sessions/${id}/messages`);
    expect(status).toBe(404);
    expect(body).toEqual({ error: "session not found" });
  }
});

test("a Session reads failed while its last message is an error", async () => {
  const { addSession, addMessage, get } = await setup();
  const alert = (id: string, sessionId: string, minute: number, kind: "warn" | "error") =>
    new SqliteMessageRepository(db).insert({
      id,
      sessionId,
      userId: USER_ID,
      role: "assistant",
      kind,
      content: "radio.scan failed.",
      redactions: [],
      partial: false,
      traceId: `trace-${id}`,
      createdAt: at(minute),
    });
  await addSession("broken", 1);
  await alert("e1", "broken", 6, "error");
  await addSession("answered", 2);
  await alert("e2", "answered", 3, "error");
  await addMessage("m1", "answered", "user", 4);
  await addSession("warned", 2);
  await alert("w1", "warned", 2, "warn");

  const { body } = await get("/sessions");

  expect(body.items.map((item: any) => [item.id, item.failed])).toEqual([
    ["broken", true],
    ["answered", undefined],
    ["warned", undefined],
  ]);
});
