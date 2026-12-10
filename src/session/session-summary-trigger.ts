import {
  estimateTokens,
  SESSION_SUMMARIZE_JOB,
  sessionSummarizeJobId,
  sessionSummaryBlock,
  TURN_JOB_MAX_ATTEMPTS,
  turnsToSummarize,
} from "@june/core";
import type {
  Envelope,
  IClock,
  ISessionSummaryReader,
  Message,
  NewJob,
  SessionSummarizePayload,
} from "@june/core";

/** Tokens of the `<session_summary untrusted="true">` wrapper around the summary text. */
export const SUMMARY_BLOCK_OVERHEAD_TOKENS = estimateTokens(sessionSummaryBlock(""));

export interface SessionSummaryTriggerDeps {
  readonly summaries: ISessionSummaryReader;
  /** `JUNE_SUMMARY_TOKENS`: a refreshed summary may grow to this, and its block comes out of the history budget. */
  readonly summaryTokens: number;
  readonly clock: IClock;
}

/**
 * Decides, when a Turn finishes, whether its reply pushed Turns out of the history window that the
 * Session summary does not cover yet. Only then is there a `session.summarize` job to commit with
 * the reply (ADR-0005). No model call: the reply path only reads the summary row.
 */
export class SessionSummaryTrigger {
  constructor(private readonly deps: SessionSummaryTriggerDeps) {}

  /**
   * `messages` is the whole Session including this Turn's reply; `budgetTokens` is the smallest
   * summary-and-history budget the next Turn can get (`BuiltContext.nextHistoryBudget`: every other
   * block at its cap). The window is that budget less a summary at its cap, so a Turn the next
   * context cuts is already summarized. Null when nothing new fell out.
   */
  public async job(
    envelope: Envelope,
    turnId: string,
    messages: readonly Message[],
    budgetTokens: number,
  ): Promise<NewJob | null> {
    const { userId, sessionId } = envelope;
    const summary = await this.deps.summaries.find(userId, sessionId);
    const windowTokens = Math.max(
      0,
      budgetTokens - this.deps.summaryTokens - SUMMARY_BLOCK_OVERHEAD_TOKENS,
    );
    const newest = turnsToSummarize(messages, windowTokens, summary?.throughTurnId ?? null).at(
      -1,
    )?.[0];
    if (!newest) return null;
    const payload: SessionSummarizePayload = {
      principal: envelope.principal,
      userId,
      sessionId,
      turnId,
      throughTurnId: newest.id,
      traceId: envelope.traceId,
    };
    const now = this.deps.clock.now().getTime();
    return {
      id: sessionSummarizeJobId(sessionId, turnId),
      kind: SESSION_SUMMARIZE_JOB,
      payload: JSON.stringify(payload),
      maxAttempts: TURN_JOB_MAX_ATTEMPTS,
      runAt: now,
      now,
    };
  }
}
