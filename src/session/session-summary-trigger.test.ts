import { expect, test } from "bun:test";

import { fakeClock } from "@june/core";
import type { Envelope, ISessionSummaryReader, Message, SessionSummary } from "@june/core";

import { SessionSummaryTrigger, SUMMARY_BLOCK_OVERHEAD_TOKENS } from "./session-summary-trigger.ts";

const envelope: Envelope = { userId: "me", sessionId: "s1", traceId: "trace", principal: "user" };
const NOW = Date.parse("2026-01-02T00:00:00.000Z");
const SUMMARY_TOKENS = 10;
/** What the block can take at most, so a budget of `RESERVE + n` leaves `n` tokens for history. */
const RESERVE = SUMMARY_TOKENS + SUMMARY_BLOCK_OVERHEAD_TOKENS;

const message = (id: string, role: Message["role"], content: string): Message => ({
  id,
  sessionId: "s1",
  userId: "me",
  role,
  kind: "chat",
  content,
  redactions: [],
  partial: false,
  traceId: "t",
  createdAt: "2026-01-01T00:00:00.000Z",
});

// 4 tokens per Turn.
const SESSION = [
  message("u1", "user", "aaaaaaaa"),
  message("a1", "assistant", "bbbbbbbb"),
  message("u2", "user", "cccccccc"),
  message("a2", "assistant", "dddddddd"),
  message("u3", "user", "eeeeeeee"),
  message("a3", "assistant", "ffffffff"),
];

const reader = (throughTurnId: string | null): ISessionSummaryReader => ({
  find: async (userId, sessionId): Promise<SessionSummary | null> =>
    throughTurnId === null
      ? null
      : { userId, sessionId, throughTurnId, content: "s", updatedAt: "old" },
});

const trigger = (throughTurnId: string | null = null) =>
  new SessionSummaryTrigger({
    summaries: reader(throughTurnId),
    summaryTokens: SUMMARY_TOKENS,
    clock: fakeClock(NOW),
  });

test("a reply that pushes Turns out of the window queues one summarize job through the newest dropped Turn", async () => {
  const job = await trigger().job(envelope, "u3", SESSION, RESERVE + 4);

  expect(job).toEqual({
    id: "session.summarize:s1:u3",
    kind: "session.summarize",
    payload: JSON.stringify({
      principal: "user",
      userId: "me",
      sessionId: "s1",
      turnId: "u3",
      throughTurnId: "u2",
      traceId: "trace",
    }),
    maxAttempts: 3,
    runAt: NOW,
    now: NOW,
  });
});

test("the window leaves room for a summary at its cap, so no Turn is cut without being summarized", async () => {
  const job = await trigger().job(envelope, "u3", SESSION, 12);

  expect(JSON.parse(job!.payload).throughTurnId).toBe("u3");
});

test("no job while every Turn fits the window", async () => {
  expect(await trigger().job(envelope, "u3", SESSION, RESERVE + 12)).toBeNull();
});

test("no job when the summary already covers every Turn outside the window", async () => {
  expect(await trigger("u2").job(envelope, "u3", SESSION, RESERVE + 4)).toBeNull();
});
