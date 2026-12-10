import { expect, test } from "bun:test";

import { fakeClock, fakeIds } from "@june/core";
import type { IMessageRepository, ISessionRepository, Message, Session } from "@june/core";

import { SessionManager, SessionNotFound } from "./session-manager.ts";

class MemorySessions implements ISessionRepository {
  readonly rows: Session[] = [];
  public async insert(session: Session): Promise<void> {
    this.rows.push(session);
  }
  public async findById(userId: string, sessionId: string): Promise<Session | null> {
    return this.rows.find((s) => s.id === sessionId && s.userId === userId) ?? null;
  }
}

class MemoryMessages implements IMessageRepository {
  readonly rows: Message[] = [];
  public async insert(message: Message): Promise<void> {
    this.rows.push(message);
  }
  public async listBySession(userId: string, sessionId: string): Promise<readonly Message[]> {
    return this.rows.filter((m) => m.sessionId === sessionId && m.userId === userId);
  }
}

function build() {
  const sessions = new MemorySessions();
  const messages = new MemoryMessages();
  const manager = new SessionManager(sessions, messages, fakeIds(), fakeClock());
  return { manager, sessions, messages };
}

test("create stores a session for the user and channel and returns it", async () => {
  const { manager, sessions } = build();

  const created = await manager.create("local", "api");

  expect(created).toMatchObject({ userId: "local", channel: "api" });
  expect(created.id.length).toBeGreaterThan(0);
  expect(sessions.rows).toEqual([created]);
});

test("get returns the session for its owner", async () => {
  const { manager } = build();
  const created = await manager.create("local", "api");

  expect(await manager.get("local", created.id)).toEqual(created);
});

test("unknown and other-user ids both fail with the same SessionNotFound", async () => {
  const { manager } = build();
  const created = await manager.create("local", "api");

  const unknown = await manager.get("local", "nope").catch((e: unknown) => e);
  const foreign = await manager.get("mallory", created.id).catch((e: unknown) => e);

  expect(unknown).toBeInstanceOf(SessionNotFound);
  expect(foreign).toBeInstanceOf(SessionNotFound);
  expect((foreign as Error).message).toBe((unknown as Error).message);
});

test("appended messages carry user id, session id, role and partial flag", async () => {
  const { manager, messages } = build();
  const { id } = await manager.create("local", "api");

  await manager.appendUser("local", id, { content: "hi", redactions: [], traceId: "t1" });
  await manager.appendAssistant("local", id, {
    content: "yo",
    redactions: [],
    traceId: "t1",
    partial: true,
  });

  expect(messages.rows.map((m) => [m.role, m.userId, m.sessionId, m.partial])).toEqual([
    ["user", "local", id, false],
    ["assistant", "local", id, true],
  ]);
});

test("appending to another user's session fails with SessionNotFound", async () => {
  const { manager, messages } = build();
  const { id } = await manager.create("local", "api");

  const error = await manager
    .appendUser("mallory", id, { content: "hi", redactions: [], traceId: "t" })
    .catch((e: unknown) => e);

  expect(error).toBeInstanceOf(SessionNotFound);
  expect(messages.rows).toEqual([]);
});

test("history returns the whole conversation oldest first, for the owner only", async () => {
  const { manager } = build();
  const session = await manager.create("local", "api");
  const input = { content: "x", redactions: [], traceId: "t" };
  await manager.appendUser("local", session.id, { ...input, content: "q1" });
  await manager.appendAssistant("local", session.id, { ...input, content: "a1" });

  const history = await manager.history("local", session.id);

  expect(history.map((m) => m.content)).toEqual(["q1", "a1"]);
  await expect(manager.history("other", session.id)).rejects.toBeInstanceOf(SessionNotFound);
});

test("history with a budget returns only the newest whole Turns that fit", async () => {
  const { manager } = build();
  const session = await manager.create("local", "api");
  const input = { content: "x", redactions: [], traceId: "t" };
  await manager.appendUser("local", session.id, { ...input, content: "q1q1q1q1" });
  await manager.appendAssistant("local", session.id, { ...input, content: "a1a1a1a1" });
  await manager.appendUser("local", session.id, { ...input, content: "q2q2q2q2" });
  await manager.appendAssistant("local", session.id, { ...input, content: "a2a2a2a2" });

  const history = await manager.history("local", session.id, 4);

  expect(history.map((m) => m.content)).toEqual(["q2q2q2q2", "a2a2a2a2"]);
});
