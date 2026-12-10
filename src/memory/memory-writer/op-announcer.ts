import { canonicalJson, sha256Hex } from "@june/core";
import type { Envelope, IAuditLog, IEventBus, MemoryOp } from "@june/core";

import type { Outcome } from "./types.ts";

const AUDIT_ACTION = {
  written: "memory.written",
  denied: "memory.denied",
  forgotten: "memory.forgotten",
} as const;

/** One audit row (hashes only) and the domain event of a written or forgotten Memory. */
export class OpAnnouncer {
  constructor(
    private readonly audit: IAuditLog,
    private readonly events: IEventBus,
  ) {}

  public async announce(
    op: MemoryOp,
    outcome: Outcome,
    envelope: Envelope,
    now: string,
  ): Promise<void> {
    const { result, memoryId, contentHash } = outcome;
    const payloadHash = await sha256Hex(
      canonicalJson({ op: op.op, memoryId, verdict: result.status, contentHash }),
    );
    await this.audit.append({
      envelope,
      action: AUDIT_ACTION[result.status],
      payloadHash,
      occurredAt: now,
    });
    if (result.status === "written")
      await this.publish("memory.written", result.memory.id, envelope, now);
    if (result.status === "forgotten")
      await this.publish("memory.forgotten", result.memoryId, envelope, now);
  }

  private async publish(
    type: "memory.written" | "memory.forgotten",
    memoryId: string,
    envelope: Envelope,
    now: string,
  ) {
    await this.events.publish({ type, envelope, occurredAt: now, payload: { memoryId } });
  }
}
