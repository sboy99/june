import { expect, test } from "bun:test";

import type { LoopEvent } from "@june/core";

import { TurnFailure } from "./errors.ts";
import { ReplyDraft } from "./reply-draft.ts";

test("reports a partial outcome until the Loop finishes", () => {
  const draft = new ReplyDraft();
  expect(draft.outcome).toBe("partial");
  draft.finish(false);
  expect(draft.outcome).toBe("completed");
});

test("stays partial when the stream was aborted", () => {
  const draft = new ReplyDraft();
  draft.finish(true);
  expect(draft.completed).toBe(false);
});

test("reports failed once a failure is recorded, even if the Loop finished", () => {
  const draft = new ReplyDraft();
  draft.finish(false);
  draft.fail(new TurnFailure("internal", "boom"));
  expect(draft.outcome).toBe("failed");
});

test("accumulates streamed text in order", () => {
  const draft = new ReplyDraft();
  draft.appendText("Hel");
  draft.appendText("lo");
  expect(draft.content).toBe("Hello");
});

test("sums redaction counts per kind across batches", () => {
  const draft = new ReplyDraft();
  draft.addRedactions([{ kind: "email", count: 1 }]);
  draft.addRedactions([
    { kind: "email", count: 2 },
    { kind: "phone", count: 1 },
  ]);
  expect(draft.mergedRedactions()).toEqual([
    { kind: "email", count: 3 },
    { kind: "phone", count: 1 },
  ]);
});

test("takes model, usage, stop reason and steps from the done event", () => {
  const draft = new ReplyDraft();
  draft.recordDone({
    type: "done",
    model: "m",
    usage: { inputTokens: 3, outputTokens: 4 },
    stopReason: "end",
    steps: 2,
  } as Extract<LoopEvent, { type: "done" }>);
  draft.finish(false);
  expect(draft.doneData()).toEqual({
    model: "m",
    usage: { inputTokens: 3, outputTokens: 4 },
    partial: false,
    stopReason: "end",
    steps: 2,
  });
});
