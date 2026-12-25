import { canonicalToolCall, METRIC, sha256Hex } from "@june/core";
import type {
  GateId,
  GuardInput,
  GuardVerdict,
  IAuditLog,
  IClock,
  IEventBus,
  IGuard,
  IMetrics,
  Redaction,
  ToolArgs,
  ToolCall,
} from "@june/core";

import type { Check } from "./check.ts";

interface Run {
  readonly content: string;
  readonly redactions: readonly Redaction[];
  /** Set when a Check denied (stops the run) or asked (the run carries on to finish redacting). */
  readonly stop?: { readonly action: "ask" | "deny"; readonly reason: string };
}

const TOOL_AUDIT_ACTION = {
  allow: "tool.allowed",
  ask: "tool.asked",
  deny: "tool.denied",
} as const;
const UNPARSEABLE_ARGS: ToolArgs = { redacted: "[REDACTED:unparseable_args]" };

/** One Gate: runs its Checks in order, audits any redaction or denial (hash only), publishes denials. */
export class GuardPipeline implements IGuard {
  constructor(
    private readonly gate: GateId,
    private readonly checks: readonly Check[],
    private readonly audit: IAuditLog,
    private readonly events: IEventBus,
    private readonly clock: IClock,
    /** Counts every verdict as `gate.verdict` by gate and action. */
    private readonly metrics?: IMetrics,
  ) {}

  /**
   * Runs the Checks and records the outcome. A Tool call is canonicalised here, so the checked
   * and hashed content has one source; its verdict always carries the redacted args.
   */
  public async check(input: GuardInput): Promise<GuardVerdict> {
    const call = input.toolCall;
    if (call) return this.checkToolCall({ ...input, content: canonicalToolCall(call) }, call);
    // Gate 3: the Memory writer records every verdict itself (one `memory_ops` row and one audit row).
    if (input.memoryOp) return this.counted(verdictOf(this.run(input.content, input)));
    const verdict = this.inspect(input.content);
    await this.record(input, verdict);
    return verdict;
  }

  /** Pure: runs the Checks with no audit and no event, so a stream can probe a window repeatedly. */
  public inspect(text: string): GuardVerdict {
    return verdictOf(this.run(text));
  }

  /** Audits a verdict (hash of `input.content` only) and publishes denials. */
  public async record(input: GuardInput, verdict: GuardVerdict): Promise<void> {
    this.counted(verdict);
    if (input.toolCall) return this.recordToolVerdict(input, verdict);
    if (verdict.action === "redact")
      await this.audit.append(await this.entry(input, "gate.redacted"));
    if (verdict.action === "deny") await this.recordDeny(input, "gate.denied", verdict.reason);
  }

  private counted(verdict: GuardVerdict): GuardVerdict {
    this.metrics?.counter(METRIC.gateVerdict, { gate: String(this.gate), verdict: verdict.action });
    return verdict;
  }

  private async checkToolCall(input: GuardInput, call: ToolCall): Promise<GuardVerdict> {
    if (input.invalidArgs) {
      const denied: GuardVerdict = {
        action: "deny",
        reason: "invalid tool call",
        redactedArgs: {},
      };
      await this.record(input, denied);
      return denied;
    }
    const run = this.run(input.content, input);
    const redactedArgs = run.redactions.length === 0 ? call.args : parseArgs(run.content);
    const verdict: GuardVerdict = run.stop
      ? { ...run.stop, redactedArgs }
      : {
          action: "allow",
          redactedArgs,
          ...(run.redactions.length === 0 ? {} : { redactions: run.redactions }),
        };
    await this.record(input, verdict);
    return verdict;
  }

  private run(text: string, input?: GuardInput): Run {
    let content = text;
    let redactions: readonly Redaction[] = [];
    let ask: Run["stop"];
    for (const check of this.checks) {
      const result = check.check(content, input);
      if (result.action === "deny")
        return { content, redactions, stop: { action: "deny", reason: result.reason } };
      if (result.action === "ask") ask ??= { action: "ask", reason: result.reason };
      if (result.action === "redact") {
        content = result.content;
        redactions = mergeRedactions(redactions, result.redactions);
      }
    }
    return { content, redactions, stop: ask };
  }

  /** Every Gate 2 verdict writes exactly one audit row. */
  private async recordToolVerdict(input: GuardInput, verdict: GuardVerdict): Promise<void> {
    if (verdict.action === "redact") return;
    if (verdict.action === "deny") return this.recordDeny(input, "tool.denied", verdict.reason);
    await this.audit.append(await this.entry(input, TOOL_AUDIT_ACTION[verdict.action]));
  }

  private async recordDeny(
    input: GuardInput,
    action: "gate.denied" | "tool.denied",
    reason: string,
  ): Promise<void> {
    await this.audit.append(await this.entry(input, action));
    await this.events.publish({
      type: "gate.denied",
      envelope: input.envelope,
      occurredAt: this.clock.now().toISOString(),
      payload: { gate: this.gate, reason },
    });
  }

  private async entry(input: GuardInput, action: string) {
    return {
      envelope: input.envelope,
      action,
      payloadHash: await sha256Hex(input.content),
      occurredAt: this.clock.now().toISOString(),
    };
  }
}

function verdictOf(run: Run): GuardVerdict {
  if (run.stop?.action === "deny") return { action: "deny", reason: run.stop.reason };
  if (run.stop) return { action: "ask", reason: run.stop.reason };
  const { content, redactions } = run;
  return redactions.length === 0 ? { action: "allow" } : { action: "redact", content, redactions };
}

/** Reads the args back out of redacted canonical JSON; a redaction that broke the JSON yields a placeholder. */
function parseArgs(redactedCall: string): ToolArgs {
  try {
    const parsed: unknown = JSON.parse(redactedCall);
    const args =
      typeof parsed === "object" && parsed !== null
        ? (parsed as { args?: unknown }).args
        : undefined;
    return typeof args === "object" && args !== null && !Array.isArray(args)
      ? (args as ToolArgs)
      : UNPARSEABLE_ARGS;
  } catch {
    return UNPARSEABLE_ARGS;
  }
}

function mergeRedactions(
  base: readonly Redaction[],
  added: readonly Redaction[],
): readonly Redaction[] {
  const counts = new Map(base.map((r) => [r.kind, r.count]));
  for (const { kind, count } of added) counts.set(kind, (counts.get(kind) ?? 0) + count);
  return [...counts].map(([kind, count]) => ({ kind, count }));
}
