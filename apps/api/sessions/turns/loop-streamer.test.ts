import { expect, test } from "bun:test";

import type { Envelope, LoopEvent, ToolCallRecord } from "@june/core";

import type { TurnDeps } from "./deps.ts";
import { LoopStreamer } from "./loop-streamer.ts";
import { ReplyDraft } from "./reply-draft.ts";

const envelope: Envelope = { userId: "local", sessionId: "s1", traceId: "t1", principal: "user" };

const toolCall = (callId: string): LoopEvent => ({
  type: "tool_call",
  call: { callId, toolName: "files.read", args: {} },
  verdict: "allow",
  recordId: `row-${callId}`,
});

test("after an abort a running tool's outcome is stored and nothing else is", async () => {
  const abort = new AbortController();
  const inserted: ToolCallRecord[] = [];
  const outcomes: unknown[] = [];
  const deps = {
    loop: {
      async *run() {
        yield toolCall("c1");
        abort.abort();
        yield {
          type: "tool_result",
          callId: "c1",
          toolName: "files.read",
          ran: true,
          result: { ok: true, output: "done" },
          costUsd: 0.5,
        };
        yield toolCall("c2");
      },
    },
    gates: { reply: (events: AsyncIterable<LoopEvent>) => events },
    toolCalls: {
      insert: async (row: ToolCallRecord) => void inserted.push(row),
      recordOutcome: async (...outcome: unknown[]) => void outcomes.push(outcome),
    },
    clock: { now: () => new Date("2026-01-01T00:00:00.000Z") },
  } as unknown as TurnDeps;
  const streamer = new LoopStreamer(deps, envelope, {} as never, new ReplyDraft());

  const sent = await Array.fromAsync(
    streamer.run({
      messages: [],
      turnId: "m1",
      signal: abort.signal,
      policy: {} as never,
      selection: {} as never,
    }),
  );

  expect(sent.map((e) => e.event)).toEqual(["tool_call", "tool_result"]);
  expect(inserted.map((row) => [row.id, row.messageId, row.verdict])).toEqual([
    ["row-c1", "m1", "allow"],
  ]);
  expect(outcomes).toEqual([["local", "row-c1", { ok: true, output: "done", costUsd: 0.5 }]]);
});
