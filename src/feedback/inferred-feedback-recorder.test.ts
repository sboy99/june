import { expect, test } from "bun:test";

import { recorderWith } from "./test-fakes.ts";

test("records an inferred kind once per Turn and moves Affect once", async () => {
  const { recorder, feedback, applied } = recorderWith();

  const first = await recorder.record("me", "turn1", "correction");
  const second = await recorder.record("me", "turn1", "correction");

  expect(first).toBe(true);
  expect(second).toBe(false);
  expect(feedback.rows).toEqual([
    {
      id: "fb1",
      userId: "me",
      turnId: "turn1",
      kind: "correction",
      createdAt: "2026-01-01T01:00:00.000Z",
    },
  ]);
  expect(applied).toEqual(["me:correction:turn1"]);
});

test("different kinds on one Turn are each recorded", async () => {
  const { recorder, feedback } = recorderWith();

  await recorder.record("me", "turn1", "correction");
  await recorder.record("me", "turn1", "abandon");

  expect(feedback.rows.map((f) => f.kind)).toEqual(["correction", "abandon"]);
});

test("the same kind on another Turn of another user is a separate record", async () => {
  const { recorder, feedback } = recorderWith();

  await recorder.record("me", "turn1", "re_ask");
  await recorder.record("other", "turn1", "re_ask");

  expect(feedback.rows.map((f) => f.userId)).toEqual(["me", "other"]);
});
