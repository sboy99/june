import {
  tracedRunListSchema,
  tracedRunSchema,
  traceSchema,
  traceStepSchema,
} from "@june/contracts/traces";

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
