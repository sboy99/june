import {
  type Envelope,
  FEEDBACK_CLASSIFY_JOB,
  feedbackClassifyJobId,
  type Message,
  type NewJob,
  type Redaction,
  safeErrorText,
  sha256Hex,
  SPAN_ATTRIBUTE,
  SPAN_NAME,
  TURN_EXTRACT_JOB,
  TURN_JOB_MAX_ATTEMPTS,
  turnExtractJobId,
  type TurnExtractPayload,
} from "@june/core";
import type { ActiveSpan } from "@june/obs";

import type { TurnDeps } from "./deps.ts";
import { traced } from "./traced.ts";

/** The Session before this Turn, the Turn's stored user message, and the smallest summary-and-history budget the next Turn can get. */
export interface FinishedTurn {
  readonly history: readonly Message[];
  readonly user: Message;
  readonly summaryBudget: number;
}

export interface StoredReply {
  readonly content: string;
  readonly redactions: readonly Redaction[];
  readonly partial: boolean;
}

/** Stores the reply with the Turn's worker jobs, audits an aborted Turn, and ends the root span. */
export class TurnFinalizer {
  constructor(
    private readonly deps: TurnDeps,
    private readonly envelope: Envelope,
    private readonly root: ActiveSpan,
  ) {}

  public async finish(turn: FinishedTurn, reply: StoredReply): Promise<void> {
    try {
      const summaryJob = await this.summaryJob(turn, reply.content);
      // The reply and its Extraction, classification and summary jobs commit together, so a crash cannot lose a Turn (ADR-0005).
      await traced(this.deps, this.root, SPAN_NAME.reply, async (span) => {
        span.setAttribute("reply.partial", reply.partial);
        span.setAttribute(
          SPAN_ATTRIBUTE.gate4Verdict,
          reply.redactions.length > 0 ? "redact" : "allow",
        );
        await this.deps.sessions.appendAssistant(
          this.envelope.userId,
          this.envelope.sessionId,
          { ...reply, traceId: this.envelope.traceId },
          [...this.turnJobs(turn.user.id), ...(summaryJob ? [summaryJob] : [])],
        );
      });
      if (reply.partial) {
        await this.deps.audit.append({
          envelope: this.envelope,
          action: "turn.aborted",
          payloadHash: await sha256Hex(reply.content),
          occurredAt: this.deps.clock.now().toISOString(),
        });
      }
    } finally {
      this.root.end();
    }
  }

  /**
   * The `session.summarize` job when this reply pushes Turns out of the window, else null. Reads the
   * summary row only, never calls a model; a failed read means no job, never a lost reply.
   */
  private async summaryJob(turn: FinishedTurn, reply: string): Promise<NewJob | null> {
    if (!this.deps.summaryTrigger) return null;
    // The reply is not stored yet (it commits with the job), so it is windowed under a placeholder id
    // that no Turn id can equal: only user message ids name a Turn.
    const unstoredReply: Message = {
      ...turn.user,
      id: `${turn.user.id}:unstored-reply`,
      role: "assistant",
      content: reply,
    };
    try {
      return await this.deps.summaryTrigger.job(
        this.envelope,
        turn.user.id,
        [...turn.history, turn.user, unstoredReply],
        turn.summaryBudget,
      );
    } catch (error) {
      this.deps.logger?.warn("session_summary.trigger_failed", {
        error: safeErrorText(error),
      });
      return null;
    }
  }

  /** The worker jobs of a finished Turn: Extraction and Feedback classification (ADR-0005). */
  private turnJobs(turnId: string): readonly NewJob[] {
    const payload: TurnExtractPayload = {
      userId: this.envelope.userId,
      sessionId: this.envelope.sessionId,
      turnId,
      traceId: this.envelope.traceId,
      principal: this.envelope.principal,
    };
    const now = this.deps.clock.now().getTime();
    const job = (id: string, kind: string): NewJob => ({
      id,
      kind,
      payload: JSON.stringify(payload),
      maxAttempts: TURN_JOB_MAX_ATTEMPTS,
      runAt: now,
      now,
    });
    return [
      job(turnExtractJobId(turnId), TURN_EXTRACT_JOB),
      job(feedbackClassifyJobId(turnId), FEEDBACK_CLASSIFY_JOB),
    ];
  }
}
