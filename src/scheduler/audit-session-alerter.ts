import { sha256Hex } from "@june/core";
import type { IAlerter, IAuditLog, IClock, MessageKind, Redaction, RunAlert } from "@june/core";

/** Where an alert is written: the origin Session. `SessionManager` satisfies it. */
export interface AlertSessions {
  appendAssistant(
    userId: string,
    sessionId: string,
    message: {
      readonly content: string;
      readonly redactions: readonly Redaction[];
      readonly traceId: string;
      readonly kind?: MessageKind;
    },
  ): Promise<unknown>;
}

export interface AuditSessionAlerterDeps {
  readonly audit: IAuditLog;
  readonly sessions: AlertSessions;
  readonly clock: IClock;
}

/** Tells the user a Run failed: an audit row and an assistant message in the Schedule's origin Session (D3). */
export class AuditSessionAlerter implements IAlerter {
  private readonly clock: IClock;

  constructor(private readonly deps: AuditSessionAlerterDeps) {
    this.clock = deps.clock;
  }

  public async alert(alert: RunAlert): Promise<void> {
    await this.deps.audit.append({
      envelope: {
        userId: alert.userId,
        sessionId: alert.originSessionId,
        traceId: alert.traceId,
        principal: "scheduler",
      },
      action: "run.alerted",
      payloadHash: await sha256Hex(
        JSON.stringify({
          runId: alert.runId,
          scheduleId: alert.scheduleId,
          summary: alert.summary,
        }),
      ),
      occurredAt: this.clock.now().toISOString(),
    });
    // Delivered as a scheduled result so no new Message kind is needed.
    await this.deps.sessions.appendAssistant(alert.userId, alert.originSessionId, {
      content: alert.summary,
      redactions: [],
      traceId: alert.traceId,
      kind: "scheduled_result",
    });
  }
}
