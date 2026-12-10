import { expect, test } from "bun:test";

import { fakeClock, fakeIds } from "@june/core";
import type {
  Feedback,
  IFeedbackRepository,
  IMessageRepository,
  ISessionRepository,
  Message,
  Session,
} from "@june/core";

import { FeedbackRecorder } from "./feedback-recorder.ts";

const NOW = Date.parse("2026-01-02T03:04:05.000Z");

const session = (id: string, userId: string): Session => ({
  id,
  userId,
  channel: "api",
  createdAt: "2026-01-01T00:00:00.000Z",
});
const message = (
  id: string,
  userId: string,
  sessionId: string,
  role: Message["role"],
): Message => ({
  id,
  sessionId,
  userId,
  role,
  kind: "chat",
  content: "hi",
  redactions: [],
  partial: false,
  traceId: "t",
  createdAt: "2026-01-01T00:00:00.000Z",
});

function setup(sessions: readonly Session[], messages: readonly Message[]) {
  const stored: Feedback[] = [];
  const applied: string[] = [];
  const sessionRepo: ISessionRepository = {
    insert: async () => {},
    findById: async (userId, id) =>
      sessions.find((s) => s.userId === userId && s.id === id) ?? null,
  };
  const messageRepo: IMessageRepository = {
    insert: async () => {},
    listBySession: async (userId, sessionId) =>
      messages.filter((m) => m.userId === userId && m.sessionId === sessionId),
  };
  const feedback: IFeedbackRepository = {
    insert: async (f) => void stored.push(f),
    listByTurn: async () => [],
    listSince: async () => [],
    deleteByUser: async () => 0,
  };
  const recorder = new FeedbackRecorder({
    sessions: sessionRepo,
    messages: messageRepo,
    feedback,
    clock: fakeClock(NOW),
    ids: fakeIds(() => "fb1"),
    affect: {
      applyFeedback: async (userId, kind, turnId) =>
        void applied.push(`${userId}:${kind}:${turnId}`),
    },
  });
  return { recorder, stored, applied };
}

const SEEDED = [session("s1", "me"), session("s2", "other")];
const TURNS = [
  message("turn1", "me", "s1", "user"),
  message("reply1", "me", "s1", "assistant"),
  message("turn2", "other", "s2", "user"),
];

test("stores thumbs against a Turn of the caller's own Session", async () => {
  const { recorder, stored } = setup(SEEDED, TURNS);

  const result = await recorder.record("me", "s1", "turn1", "thumbs_up");

  expect(result).toEqual({ ok: true, feedbackId: "fb1" });
  expect(stored).toEqual([
    {
      id: "fb1",
      userId: "me",
      turnId: "turn1",
      kind: "thumbs_up",
      createdAt: "2026-01-02T03:04:05.000Z",
    },
  ]);
});

test("rejects another user's Turn and stores nothing", async () => {
  const { recorder, stored } = setup(SEEDED, TURNS);

  const viaTheirSession = await recorder.record("me", "s2", "turn2", "thumbs_down");
  const viaMySession = await recorder.record("me", "s1", "turn2", "thumbs_down");

  expect(viaTheirSession).toEqual({ ok: false, reason: "not_found" });
  expect(viaMySession).toEqual({ ok: false, reason: "not_found" });
  expect(stored).toEqual([]);
});

test("rejects an unknown Turn and an assistant message id", async () => {
  const { recorder, stored } = setup(SEEDED, TURNS);

  const unknown = await recorder.record("me", "s1", "nope", "thumbs_up");
  const reply = await recorder.record("me", "s1", "reply1", "thumbs_up");

  expect(unknown).toEqual({ ok: false, reason: "not_found" });
  expect(reply).toEqual({ ok: false, reason: "not_found" });
  expect(stored).toEqual([]);
});

test("moves Affect once per stored thumbs, with the Turn as cause", async () => {
  const { recorder, applied } = setup(SEEDED, TURNS);

  await recorder.record("me", "s1", "turn1", "thumbs_down");

  expect(applied).toEqual(["me:thumbs_down:turn1"]);
});

test("a rejected Turn moves no Affect", async () => {
  const { recorder, applied } = setup(SEEDED, TURNS);

  await recorder.record("me", "s1", "turn2", "thumbs_up");

  expect(applied).toEqual([]);
});
