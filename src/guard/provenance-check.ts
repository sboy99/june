import { type GuardInput, provenanceOf, type ProvenanceSource } from "@june/core";

import { Check, type CheckResult } from "./check.ts";

const SOURCES: ReadonlySet<ProvenanceSource> = new Set(["extraction", "user", "reflection"]);

/** Gate 3: denies a Memory op without a known source, a trace id, or (for `extraction`) a Turn id. */
export class ProvenanceCheck extends Check {
  public check(_content: string, input?: GuardInput): CheckResult {
    const op = input?.memoryOp;
    if (!op) return deny("Memory write without an operation.");
    const { source, turnId, traceId, reflectionRunId, supportingTurnIds } = provenanceOf(op);
    if (!SOURCES.has(source)) return deny("Memory write without a known source.");
    if (!traceId) return deny("Memory write without a trace id.");
    if (source === "extraction" && !turnId) return deny("Extracted Memory without a Turn id.");
    if (source === "reflection" && !reflectionRunId)
      return deny("Reflection Memory without a run id.");
    if (source === "reflection" && !supportingTurnIds?.length)
      return deny("Reflection Memory without supporting Turns.");
    return { action: "pass" };
  }
}

const deny = (reason: string): CheckResult => ({ action: "deny", reason });
