import { expect, test } from "bun:test";

import {
  tracedRunListSchema,
  tracedRunSchema,
  traceSchema,
  traceStepSchema,
} from "@june/contracts/traces";

import { streamEventSchema } from "../stream.ts";
import { checkSchema } from "./fixtures.ts";

const step = {
  id: "st-1",
  name: "llm.step",
  kind: "llm",
  startMs: 12,
  durationMs: 840,
  status: "ok",
  rows: [{ key: "model", value: "main" }],
  code: "on it",
};

checkSchema("traceStep", traceStepSchema, step, { ...step, kind: "network" });
checkSchema("trace", traceSchema, [step], [{ ...step, durationMs: -1 }]);

checkSchema(
  "traceStep of a tool call",
  traceStepSchema,
  { ...step, kind: "tool", status: "pending", callId: "c-1" },
  { ...step, callId: "" },
);

const traced = {
  id: "t-1",
  sessionId: "s-1",
  prompt: "count the noise",
  startedAt: "2026-12-24T10:00:00.000Z",
};
checkSchema("tracedRun", tracedRunSchema, traced, { ...traced, startedAt: 0 });
checkSchema("tracedRunList", tracedRunListSchema, [traced], traced);

test("streams a trace step as an event carrying its trace id and the whole step", () => {
  const step = {
    id: "s1",
    name: "route.plan",
    kind: "tool",
    startMs: 0,
    durationMs: 5,
    status: "running",
    rows: [],
  };

  const event = streamEventSchema.parse({ type: "trace_step", id: 3, traceId: "t1", step });

  expect(event).toMatchObject({ type: "trace_step", traceId: "t1", step });
});
