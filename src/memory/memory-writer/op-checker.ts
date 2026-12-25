import type { Envelope, GuardVerdict, IGuard, MemoryOp } from "@june/core";

import { NOT_EMBEDDED } from "../memory-index";
import type { Checked } from "./types.ts";

/** Runs Gate 3 over one op alone. It returns a verdict only; nothing is recorded here. */
export class OpChecker {
  constructor(private readonly gate3: IGuard) {}

  public async check(op: MemoryOp, envelope: Envelope): Promise<Checked> {
    const content = op.op === "forget" ? "" : op.memory.content;
    const verdict = await this.gate3.check({ gate: 3, envelope, content, memoryOp: op });
    const denied = deniedReason(verdict);
    if (denied) return { op, denied };
    return {
      op,
      content: verdict.action === "redact" ? verdict.content : content,
      embedding: NOT_EMBEDDED,
    };
  }
}

function deniedReason(verdict: GuardVerdict): string | undefined {
  return verdict.action === "deny" || verdict.action === "ask" ? verdict.reason : undefined;
}
