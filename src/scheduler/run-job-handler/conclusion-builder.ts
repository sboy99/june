import type { Redaction, RunAlert, RunOutcome, StopReason } from "@june/core";

import type { RunMessage } from "./types.ts";

export interface Outcome {
  readonly content: string;
  readonly redactions: readonly Redaction[];
  readonly stopReason: StopReason | "no_result";
  /** Gate 2 denials in the Loop, by Tool name. Names and counts only. */
  readonly deniedCountsByTool: ReadonlyMap<string, number>;
}

export type Reply = Pick<RunMessage, "content" | "redactions" | "traceId">;

export type Alert = Pick<RunAlert, "severity" | "summary">;

/** What to do with a finished Loop: the reply to deliver, the alert to raise, how the Run ends. */
export interface Conclusion {
  readonly status: RunOutcome["status"];
  readonly error: string | null;
  readonly reply: Reply | null;
  readonly alert: Alert | null;
}

/** Turns a finished Loop into a `Conclusion`, and words the alert text. */
export class ConclusionBuilder {
  /**
   * A Loop that stopped on a budget, or produced nothing, fails the Run without a retry. Otherwise
   * the Run succeeds, or is `denied` with a one-line note and an alert when a Gate 2 denial happened.
   */
  public build(outcome: Outcome, traceId: string): Conclusion {
    const denied = outcome.deniedCountsByTool;
    if (outcome.stopReason !== "end") {
      const alert = this.failureAlert(`stopped on ${outcome.stopReason}`, denied);
      return { status: "failed", error: `run stopped: ${outcome.stopReason}`, reply: null, alert };
    }
    if (outcome.content.trim() === "") {
      return {
        status: "failed",
        error: "run produced no result",
        reply: null,
        alert: this.failureAlert("no result", denied),
      };
    }
    const reply = { content: outcome.content, redactions: outcome.redactions, traceId };
    if (denied.size === 0) return { status: "succeeded", error: null, reply, alert: null };
    return {
      status: "denied",
      error: `Denied tool calls: ${this.describeDenied(denied)}.`,
      reply,
      alert: { severity: "warn", summary: this.alertSummary(null, denied) },
    };
  }

  public failureAlert(failure: string, denied: ReadonlyMap<string, number>): Alert {
    return { severity: "error", summary: this.alertSummary(failure, denied) };
  }

  /** One sentence for the user: what failed and which Tool calls were denied. Never args or output. */
  private alertSummary(failure: string | null, denied: ReadonlyMap<string, number>): string {
    const parts = [
      failure
        ? `Scheduled run failed: ${failure}.`
        : "Scheduled run finished, but some tool calls were denied.",
    ];
    if (denied.size > 0) parts.push(`Denied tool calls: ${this.describeDenied(denied)}.`);
    return parts.join(" ");
  }

  private describeDenied(denied: ReadonlyMap<string, number>): string {
    return [...denied].map(([tool, count]) => `${tool} x${count}`).join(", ");
  }
}
