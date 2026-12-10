import { expect, test } from "bun:test";

import { loadSessionSummaryConfig } from "./session-summary-config.ts";

test("the summary cap defaults to 500 tokens, and blank counts as unset", () => {
  expect(loadSessionSummaryConfig({})).toEqual({ tokens: 500 });
  expect(loadSessionSummaryConfig({ JUNE_SUMMARY_TOKENS: "" })).toEqual({ tokens: 500 });
});

test("JUNE_SUMMARY_TOKENS sets the cap", () => {
  expect(loadSessionSummaryConfig({ JUNE_SUMMARY_TOKENS: "200" })).toEqual({ tokens: 200 });
});

test("a bad value names its variable", () => {
  expect(() => loadSessionSummaryConfig({ JUNE_SUMMARY_TOKENS: "0" })).toThrow(
    "JUNE_SUMMARY_TOKENS",
  );
  expect(() => loadSessionSummaryConfig({ JUNE_SUMMARY_TOKENS: "many" })).toThrow(
    "JUNE_SUMMARY_TOKENS",
  );
});
