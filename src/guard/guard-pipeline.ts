import { sha256Hex } from "@june/core";
import type { GateId, GuardInput, GuardVerdict, IAuditLog, IEventBus, IGuard, Redaction } from "@june/core";
import type { Check } from "./check.ts";

/** One Gate: runs its Checks in order, audits any redaction or denial (hash only), publishes denials. */
export class GuardPipeline implements IGuard {
  constructor(
    private readonly gate: GateId,
    private readonly checks: readonly Check[],
    private readonly audit: IAuditLog,
    private readonly events: IEventBus,
  ) {}

  async check(input: GuardInput): Promise<GuardVerdict> {
    let content = input.content;
    let redactions: readonly Redaction[] = [];
    for (const check of this.checks) {
      const result = check.check(content);
      if (result.action === "deny") {
        await this.recordDeny(input, result.reason);
        return { action: "deny", reason: result.reason };
      }
      if (result.action === "redact") {
        content = result.content;
        redactions = mergeRedactions(redactions, result.redactions);
      }
    }
    if (redactions.length === 0) return { action: "allow" };
    await this.audit.append(await this.entry(input, "gate.redacted"));
    return { action: "redact", content, redactions };
  }

  private async recordDeny(input: GuardInput, reason: string): Promise<void> {
    await this.audit.append(await this.entry(input, "gate.denied"));
    await this.events.publish({
      type: "gate.denied",
      envelope: input.envelope,
      occurredAt: new Date().toISOString(),
      payload: { gate: this.gate, reason },
    });
  }

  private async entry(input: GuardInput, action: "gate.redacted" | "gate.denied") {
    return {
      envelope: input.envelope,
      action,
      payloadHash: await sha256Hex(input.content),
      occurredAt: new Date().toISOString(),
    };
  }
}

function mergeRedactions(base: readonly Redaction[], added: readonly Redaction[]): readonly Redaction[] {
  const counts = new Map(base.map((r) => [r.kind, r.count]));
  for (const { kind, count } of added) counts.set(kind, (counts.get(kind) ?? 0) + count);
  return [...counts].map(([kind, count]) => ({ kind, count }));
}
