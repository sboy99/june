import { expect, test } from "bun:test";

import { ConclusionBuilder, type Outcome } from "./conclusion-builder.ts";

const builder = new ConclusionBuilder();
const outcome = (over: Partial<Outcome>): Outcome => ({
  content: "hello",
  redactions: [],
  stopReason: "end",
  deniedCountsByTool: new Map(),
  ...over,
});

test("succeeds with a reply and no alert when nothing was denied", () => {
  const result = builder.build(outcome({}), "t");

  expect(result.status).toBe("succeeded");
  expect(result.reply).toEqual({ content: "hello", redactions: [], traceId: "t" });
  expect(result.alert).toBeNull();
});

test("ends denied with a note and an alert naming denied Tools and counts", () => {
  const result = builder.build(outcome({ deniedCountsByTool: new Map([["shell", 2]]) }), "t");

  expect(result.status).toBe("denied");
  expect(result.error).toBe("Denied tool calls: shell x2.");
  expect(result.alert).toEqual({
    severity: "warn",
    summary:
      "Scheduled run finished, but some tool calls were denied. Denied tool calls: shell x2.",
  });
});

test("fails without a reply when the Loop stopped on a budget", () => {
  const result = builder.build(outcome({ stopReason: "max_steps" as never }), "t");

  expect(result.status).toBe("failed");
  expect(result.error).toBe("run stopped: max_steps");
  expect(result.reply).toBeNull();
  expect(result.alert).toEqual({
    severity: "error",
    summary: "Scheduled run failed: stopped on max_steps.",
  });
});

test("fails when the result is blank", () => {
  const result = builder.build(outcome({ content: "  \n" }), "t");

  expect(result.error).toBe("run produced no result");
  expect(result.alert).toEqual({ severity: "error", summary: "Scheduled run failed: no result." });
});
