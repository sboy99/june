import { traceSchema, traceStepSchema } from "@june/contracts/traces";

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
