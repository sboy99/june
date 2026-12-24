import { expect, test } from "bun:test";

import {
  attachmentSchema,
  cancelTurnResponseSchema,
  createSessionResponseSchema,
  feedbackRequestSchema,
  feedbackResponseSchema,
  messagePageSchema,
  messageSchema,
  sendMessageRequestSchema,
  threadPageSchema,
  threadSchema,
  toolCallSchema,
} from "@june/contracts/threads";

import { checkSchema } from "./fixtures.ts";

const AT = "2026-12-24T10:00:00.000Z";

checkSchema(
  "createSessionResponse",
  createSessionResponseSchema,
  { sessionId: "s-1" },
  { sessionId: "" },
);

checkSchema(
  "attachment",
  attachmentSchema,
  { type: "memory", memoryId: "m-1" },
  { type: "file", memoryId: "m-1" },
);

checkSchema(
  "sendMessageRequest",
  sendMessageRequestSchema,
  { content: "hello", attachments: [{ type: "memory", memoryId: "m-1" }] },
  { content: "" },
);

test("sendMessageRequest needs no attachments", () => {
  expect(sendMessageRequestSchema.parse({ content: "hi" })).toEqual({ content: "hi" });
});

checkSchema(
  "feedbackRequest",
  feedbackRequestSchema,
  { sessionId: "s-1", turnId: "t-1", kind: "thumbs_up" },
  { sessionId: "s-1", turnId: "t-1", kind: "correction" },
);

checkSchema("feedbackResponse", feedbackResponseSchema, { id: "f-1" }, {});

checkSchema(
  "thread",
  threadSchema,
  { id: "s-1", title: "Route to the depot", lastActivityAt: AT },
  { id: "s-1", title: "Route to the depot", lastActivityAt: "yesterday" },
);

checkSchema(
  "message",
  messageSchema,
  {
    id: "t-1",
    sessionId: "s-1",
    role: "assistant",
    kind: "scheduled_result",
    content: "done",
    partial: false,
    traceId: "tr-1",
    createdAt: AT,
  },
  {
    id: "t-1",
    sessionId: "s-1",
    role: "system",
    kind: "chat",
    content: "x",
    partial: false,
    traceId: "tr-1",
    createdAt: AT,
  },
);

checkSchema(
  "threadPage",
  threadPageSchema,
  { items: [{ id: "s-1", title: "Untitled", lastActivityAt: AT }], nextCursor: null },
  { items: [] },
);

checkSchema(
  "toolCall",
  toolCallSchema,
  {
    callId: "c-1",
    parentCallId: null,
    tool: "files.read",
    args: { path: "a" },
    verdict: "allow",
    ok: null,
    output: null,
  },
  {
    callId: "c-1",
    parentCallId: null,
    tool: "files.read",
    args: {},
    verdict: "maybe",
    ok: null,
    output: null,
  },
);

checkSchema("messagePage", messagePageSchema, { items: [], nextCursor: "m-1" }, { items: [] });

test("a thread may say it is live or that its last job failed, and need not", () => {
  const base = { id: "s1", title: "Mall", lastActivityAt: "2026-01-01T08:00:00.000Z" };

  const marked = threadSchema.parse({ ...base, live: true, failed: false });
  expect([marked.live, marked.failed]).toEqual([true, false]);
  expect(Object.keys(threadSchema.parse(base))).toEqual(Object.keys(base));
});

const STORED = {
  id: "m1",
  sessionId: "s1",
  role: "assistant",
  content: "Choir ahead.",
  partial: false,
  traceId: "t1",
  createdAt: "2026-01-01T08:00:00.000Z",
};

test("a message may be a warning or an error", () => {
  for (const kind of ["warn", "error"]) {
    expect(messageSchema.parse({ ...STORED, kind }).kind).toBe(kind as "warn");
  }
});

test("a reply may carry what it did and cost, and a chord line", () => {
  const extras = {
    diff: [
      { kind: "did", text: "pharmacy marked no-go" },
      { kind: "cost", text: "forty minutes" },
    ],
    chord: "[ Em — C — G — D ]",
  };

  expect(messageSchema.parse({ ...STORED, kind: "chat", ...extras })).toMatchObject(extras);
  const other = { ...STORED, kind: "chat", diff: [{ kind: "gain", text: "x" }] };
  expect(messageSchema.safeParse(other).success).toBe(false);
});

test("a tool call may say how long it took", () => {
  const call = {
    callId: "c-1",
    parentCallId: null,
    tool: "route.plan",
    args: {},
    verdict: "allow",
    ok: true,
    output: null,
  };

  expect(toolCallSchema.parse({ ...call, durationMs: 1400 }).durationMs).toBe(1400);
  expect(toolCallSchema.safeParse({ ...call, durationMs: -1 }).success).toBe(false);
});

checkSchema(
  "cancelTurnResponse",
  cancelTurnResponseSchema,
  { cancelled: true },
  { cancelled: "yes" },
);
