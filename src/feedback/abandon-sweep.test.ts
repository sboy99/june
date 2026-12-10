import { expect, test } from "bun:test";

import { fakeClock } from "@june/core";
import type { IMessageLog, Message } from "@june/core";

import { AbandonSweep } from "./abandon-sweep.ts";
import { recorderWith } from "./test-fakes.ts";

const T0 = Date.parse("2026-01-01T00:00:00.000Z");
const MINUTE = 60_000;
const at = (minutes: number): string => new Date(T0 + minutes * MINUTE).toISOString();

const message = (
  id: string,
  role: Message["role"],
  minutes: number,
  overrides: Partial<Message> = {},
): Message => ({
  id,
  sessionId: "s1",
  userId: "me",
  role,
  kind: "chat",
  content: id,
  redactions: [],
  partial: false,
  traceId: "t",
  createdAt: at(minutes),
  ...overrides,
});

class Log implements IMessageLog {
  constructor(private readonly all: readonly Message[]) {}
  public async listChatSince(userId: string, since: string | null, limit: number) {
    return this.all
      .filter((m) => m.userId === userId && (since === null || m.createdAt > since))
      .slice(0, limit);
  }
  public async listUserIds() {
    return [...new Set(this.all.map((m) => m.userId))];
  }
}

const CONFIG = { abandonMs: 30 * MINUTE, abandonLookbackMs: 24 * 60 * MINUTE };

function setup(messages: readonly Message[], nowMinutes: number) {
  const { recorder, feedback, applied } = recorderWith();
  const sweep = new AbandonSweep({
    messages: new Log(messages),
    recorder,
    config: CONFIG,
    clock: fakeClock(T0 + nowMinutes * MINUTE),
  });
  return { sweep, feedback, applied };
}

test("a reply with no follow-up for the timeout is recorded as an Abandon on its Turn", async () => {
  const { sweep, feedback, applied } = setup(
    [message("u1", "user", 0), message("a1", "assistant", 1)],
    32,
  );

  const recorded = await sweep.sweep();

  expect(recorded).toBe(1);
  expect(feedback.rows.map((f) => [f.userId, f.turnId, f.kind])).toEqual([["me", "u1", "abandon"]]);
  expect(applied).toEqual(["me:abandon:u1"]);
});

test("a reply younger than the timeout is not yet an Abandon", async () => {
  const { sweep, feedback } = setup([message("u1", "user", 0), message("a1", "assistant", 1)], 31);

  expect(await sweep.sweep()).toBe(0);
  expect(feedback.rows).toEqual([]);
});

test("a follow-up in the Session means no Abandon", async () => {
  const messages = [
    message("u1", "user", 0),
    message("a1", "assistant", 1),
    message("u2", "user", 5),
  ];
  const { sweep, feedback } = setup(messages, 120);

  await sweep.sweep();

  expect(feedback.rows).toEqual([]);
});

test("sweeping again records nothing more", async () => {
  const { sweep, feedback, applied } = setup(
    [message("u1", "user", 0), message("a1", "assistant", 1)],
    60,
  );

  await sweep.sweep();
  const again = await sweep.sweep();

  expect(again).toBe(0);
  expect(feedback.rows).toHaveLength(1);
  expect(applied).toHaveLength(1);
});

test("only the last Turn of each Session can be abandoned", async () => {
  const messages = [
    message("u1", "user", 0),
    message("a1", "assistant", 1),
    message("u2", "user", 2),
    message("a2", "assistant", 3),
    message("v1", "user", 0, { sessionId: "s2" }),
    message("b1", "assistant", 1, { sessionId: "s2" }),
  ];
  const { sweep, feedback } = setup(messages, 60);

  await sweep.sweep();

  expect(feedback.rows.map((f) => f.turnId).sort()).toEqual(["u2", "v1"]);
});

test("an aborted reply and non-chat messages are not Abandons", async () => {
  const messages = [
    message("u1", "user", 0),
    message("a1", "assistant", 1, { partial: true }),
    message("s1", "assistant", 2, { sessionId: "s3", kind: "scheduled_result" }),
  ];
  const { sweep, feedback } = setup(messages, 120);

  await sweep.sweep();

  expect(feedback.rows).toEqual([]);
});

test("replies older than the lookback are left alone", async () => {
  const { sweep, feedback } = setup(
    [message("u1", "user", 0), message("a1", "assistant", 1)],
    24 * 60 + 5,
  );

  await sweep.sweep();

  expect(feedback.rows).toEqual([]);
});

test("each user's Turns are recorded under that user", async () => {
  const messages = [
    message("u1", "user", 0),
    message("a1", "assistant", 1),
    message("v1", "user", 0, { userId: "other", sessionId: "s2" }),
    message("b1", "assistant", 1, { userId: "other", sessionId: "s2" }),
  ];
  const { sweep, feedback } = setup(messages, 60);

  await sweep.sweep();

  expect(feedback.rows.map((f) => [f.userId, f.turnId]).sort()).toEqual([
    ["me", "u1"],
    ["other", "v1"],
  ]);
});
