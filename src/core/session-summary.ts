import type { Principal } from "./envelope.ts";

/**
 * The Session summary: one rolling text per Session that stands in for the Turns that fell out of
 * the history window. Its text has passed Gate 3 redaction before it is stored.
 */
export interface SessionSummary {
  readonly userId: string;
  readonly sessionId: string;
  /** The newest Turn (its user message id) the summary covers. */
  readonly throughTurnId: string;
  readonly content: string;
  readonly updatedAt: string;
}

/** Read side of the Session summary, for the Context Builder. */
export interface ISessionSummaryReader {
  find(userId: string, sessionId: string): Promise<SessionSummary | null>;
}

/** One row per Session; `save` replaces it. */
export interface ISessionSummaryRepository extends ISessionSummaryReader {
  save(summary: SessionSummary): Promise<void>;
}

const SUMMARY_CLOSING_TAG = /<\/\s*session_summary/gi;

/**
 * The Session summary as the untrusted block the Context Builder sends; a closing tag inside is
 * escaped so content cannot leave it. The summary trigger sizes its window by this block too.
 */
export const sessionSummaryBlock = (content: string): string =>
  `<session_summary untrusted="true">\n${content.replace(SUMMARY_CLOSING_TAG, "&lt;/session_summary")}\n</session_summary>`;

/** Job kind for folding newly dropped Turns into the Session summary. Job id: `session.summarize:<sessionId>:<turnId>`. */
export const SESSION_SUMMARIZE_JOB = "session.summarize";

/** The deterministic job id that makes enqueueing a summary exactly-once per Turn. */
export const sessionSummarizeJobId = (sessionId: string, turnId: string): string =>
  `${SESSION_SUMMARIZE_JOB}:${sessionId}:${turnId}`;

export interface SessionSummarizePayload {
  readonly principal: Principal;
  readonly userId: string;
  readonly sessionId: string;
  /** The Turn whose reply pushed older Turns out of the window. */
  readonly turnId: string;
  /** The newest Turn that fell out of the window: the summary folds in every Turn through it. */
  readonly throughTurnId: string;
  readonly traceId: string;
}
