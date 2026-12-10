import { expect, test } from "bun:test";

import type { Envelope, Message, Run, Schedule } from "@june/core";

import { ReplyDeliverer } from "./reply-deliverer.ts";
import type { RunMessage, RunSessions } from "./types.ts";

const envelope: Envelope = { userId: "u", sessionId: "run", traceId: "t", principal: "scheduler" };
const schedule = { userId: "u", originSessionId: "origin" } as Schedule;
const run = { startedAt: "2026-01-01T00:00:00.000Z" } as Run;
const reply = { content: "done", redactions: [], traceId: "t" };

function build(history: Record<string, readonly Partial<Message>[]> = {}) {
  const appended: { sessionId: string; message: RunMessage }[] = [];
  const sessions: RunSessions = {
    create: async () => {
      throw new Error("unused");
    },
    appendUser: async () => {
      throw new Error("unused");
    },
    appendAssistant: async (_user, sessionId, message) => {
      appended.push({ sessionId, message });
      return {} as Message;
    },
    history: async (_user, sessionId) => (history[sessionId] ?? []) as Message[],
  };
  return { deliverer: new ReplyDeliverer(sessions), appended };
}

test("appends the reply to the Run Session and the origin Session as a scheduled result", async () => {
  const { deliverer, appended } = build();

  await deliverer.deliver(schedule, run, envelope, reply);

  expect(appended.map((a) => a.sessionId)).toEqual(["run", "origin"]);
  expect(appended[1]?.message.kind).toBe("scheduled_result");
});

test("skips what an earlier attempt already stored", async () => {
  const { deliverer, appended } = build({
    run: [{ role: "assistant" }],
    origin: [{ kind: "scheduled_result", content: "done", createdAt: "2026-01-01T00:00:01.000Z" }],
  });

  await deliverer.deliver(schedule, run, envelope, reply);

  expect(appended).toEqual([]);
});
