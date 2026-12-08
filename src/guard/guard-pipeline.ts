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

  /** Runs the Checks and records any redaction or denial. */
  async check(input: GuardInput): Promise<GuardVerdict> {
    const verdict = this.inspect(input.content);
    await this.record(input, verdict);
    return verdict;
  }

  /** Pure: runs the Checks with no audit and no event, so a stream can probe a window repeatedly. */
  inspect(text: string): GuardVerdict {
    let content = text;
    let redactions: readonly Redaction[] = [];
    for (const check of this.checks) {
      const result = check.check(content);
      if (result.action === "deny") return { action: "deny", reason: result.reason };
      if (result.action === "redact") {
        content = result.content;
        redactions = mergeRedactions(redactions, result.redactions);
      }
    }
    return redactions.length === 0 ? { action: "allow" } : { action: "redact", content, redactions };
  }

  /** Audits a redaction or denial (hash of `input.content` only) and publishes denials. */
  async record(input: GuardInput, verdict: GuardVerdict): Promise<void> {
    if (verdict.action === "redact") await this.audit.append(await this.entry(input, "gate.redacted"));
    if (verdict.action === "deny") await this.recordDeny(input, verdict.reason);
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
