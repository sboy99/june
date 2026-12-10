import { sha256Hex } from "@june/core";
import type { Envelope, IAuditLog, IClock, StopReason } from "@june/core";

/** Writes the `loop.stopped` audit row. */
export class StopAuditor {
  constructor(
    private readonly audit: IAuditLog,
    private readonly clock: IClock,
  ) {}

  /** The audit row stores a hash only; the Stop reason is a small enum, so it can be checked against `sha256Hex(reason)`. */
  public async record(envelope: Envelope, stopReason: StopReason): Promise<void> {
    await this.audit.append({
      envelope,
      action: "loop.stopped",
      payloadHash: await sha256Hex(stopReason),
      occurredAt: this.clock.now().toISOString(),
    });
  }
}
