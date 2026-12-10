import { expect, test } from "bun:test";

import type { Envelope, IToolCallRepository, Message, ToolCallRecord } from "@june/core";

import { ToolQueryBuilder } from "./tool-query.ts";

const envelope: Envelope = {
  userId: "u",
  sessionId: "s",
  traceId: "t",
  principal: "user",
};

const message = (id: string, role: "user" | "assistant", content: string) =>
  ({ id, role, content }) as Message;

const call = (messageId: string, tool: string, parentToolCallId: string | null) =>
  ({ messageId, tool, parentToolCallId }) as ToolCallRecord;

const repo = (listBySession: () => Promise<readonly ToolCallRecord[]>): IToolCallRepository =>
  ({ listBySession }) as unknown as IToolCallRepository;

test("returns only the text when the Session has no earlier user message", async () => {
  const builder = new ToolQueryBuilder(repo(() => Promise.reject(new Error("unused"))));

  expect(await builder.build(envelope, [], "hi")).toEqual({ text: "hi" });
});

test("carries over the previous message and the top-level tools it called", async () => {
  const builder = new ToolQueryBuilder(
    repo(async () => [
      call("m1", "search", null),
      call("m1", "nested", "p"),
      call("m0", "old", null),
    ]),
  );
  const history = [message("m1", "user", "before"), message("m2", "assistant", "ok")];

  expect(await builder.build(envelope, history, "now")).toEqual({
    text: "now",
    previous: "before",
    calledTools: ["search"],
  });
});

test("loses only the carry-over when reading tool calls fails", async () => {
  const builder = new ToolQueryBuilder(repo(() => Promise.reject(new Error("db down"))));
  const history = [message("m1", "user", "before")];

  expect(await builder.build(envelope, history, "now")).toEqual({
    text: "now",
    previous: "before",
    calledTools: [],
  });
});
