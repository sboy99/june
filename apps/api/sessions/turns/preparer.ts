import { SPAN_ATTRIBUTE, SPAN_NAME } from "@june/core";
import type { Envelope, Message, Redaction } from "@june/core";
import type { ActiveSpan } from "@june/obs";
import { SessionNotFound } from "@june/session";

import type { TurnDeps } from "./deps.ts";
import { traced } from "./traced.ts";

export interface Prepared {
  readonly ok: true;
  readonly text: string;
  readonly redactions: readonly Redaction[];
  readonly history: readonly Message[];
}

export interface Rejected {
  readonly ok: false;
  readonly reason: "not_found" | "denied";
  readonly error: string;
}

/** Everything that can reject a request before a stream starts: the Session lookup and Gate 1. */
export class TurnPreparer {
  constructor(
    private readonly deps: TurnDeps,
    private readonly envelope: Envelope,
    private readonly root: ActiveSpan,
  ) {}

  public async prepare(content: string): Promise<Prepared | Rejected> {
    const history = await traced(this.deps, this.root, "session.load", () =>
      this.deps.sessions.history(this.envelope.userId, this.envelope.sessionId),
    ).catch((error: unknown) => (error instanceof SessionNotFound ? null : Promise.reject(error)));
    if (history === null) return { ok: false, reason: "not_found", error: "session not found" };
    const verdict = await traced(this.deps, this.root, SPAN_NAME.gate1, async (span) => {
      const judged = await this.deps.gates.input(content, this.envelope);
      const redacted = judged.action === "allow" && judged.redactions.length > 0;
      span.setAttribute(SPAN_ATTRIBUTE.gate1Verdict, redacted ? "redact" : judged.action);
      return judged;
    });
    if (verdict.action === "deny") return { ok: false, reason: "denied", error: verdict.message };
    return {
      ok: true,
      text: verdict.text,
      redactions: verdict.redactions,
      history,
    };
  }
}
