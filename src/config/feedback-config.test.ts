import { expect, test } from "bun:test";

import { loadFeedbackConfig } from "./feedback-config.ts";

test("defaults to a 30 minute Abandon timeout, 0.7 confidence and a 24 hour sweep lookback", () => {
  expect(loadFeedbackConfig({})).toEqual({
    abandonMs: 1_800_000,
    minConfidence: 0.7,
    abandonLookbackMs: 86_400_000,
  });
});

test("reads every variable, treating blanks as unset", () => {
  expect(
    loadFeedbackConfig({
      JUNE_FEEDBACK_ABANDON_MINUTES: "5",
      JUNE_FEEDBACK_MIN_CONFIDENCE: "0.9",
      JUNE_FEEDBACK_ABANDON_LOOKBACK_HOURS: "",
    }),
  ).toEqual({ abandonMs: 300_000, minConfidence: 0.9, abandonLookbackMs: 86_400_000 });
});

test("fails naming the bad variable without echoing its value", () => {
  expect(() => loadFeedbackConfig({ JUNE_FEEDBACK_MIN_CONFIDENCE: "2" })).toThrow(
    new Error("Invalid configuration: JUNE_FEEDBACK_MIN_CONFIDENCE"),
  );
  expect(() => loadFeedbackConfig({ JUNE_FEEDBACK_ABANDON_MINUTES: "0" })).toThrow(
    new Error("Invalid configuration: JUNE_FEEDBACK_ABANDON_MINUTES"),
  );
});
