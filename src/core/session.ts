import type { NewJob } from "./jobs.ts";
import type { ToolCallRecord } from "./tool-calls.ts";

export type Channel = "api" | "cli" | "scheduler";

/**
 * `scheduled_result` marks a Run's result delivered into the Session its Schedule was created in;
 * `warn` and `error` mark a Run's alert there.
 */
export type AlertSeverity = "warn" | "error";
export type MessageKind = "chat" | "scheduled_result" | AlertSeverity;

export interface Session {
  readonly id: string;
  readonly userId: string;
  readonly channel: Channel;
  readonly createdAt: string;
}

/** A kind of sensitive value redacted from a message, and how many times. */
export interface Redaction {
  readonly kind: string;
  readonly count: number;
}

export interface Message {
  readonly id: string;
  readonly sessionId: string;
  readonly userId: string;
  readonly role: "user" | "assistant";
  readonly kind: MessageKind;
  /** Redacted text only; a raw secret or PII value is never stored. */
  readonly content: string;
  readonly redactions: readonly Redaction[];
  /** True when the reply was cut short or aborted. */
  readonly partial: boolean;
  readonly traceId: string;
  readonly createdAt: string;
}

/** Data access for sessions, scoped by `userId`. */
export interface ISessionRepository {
  insert(session: Session): Promise<void>;
  findById(userId: string, sessionId: string): Promise<Session | null>;
}

/** Data access for messages, scoped by `userId`. */
export interface IMessageRepository {
  /**
   * With `job`, the message and the job commit in one transaction (ADR-0005); a job whose id
   * already exists is ignored.
   */
  insert(message: Message, job?: NewJob | readonly NewJob[]): Promise<void>;
  listBySession(userId: string, sessionId: string): Promise<readonly Message[]>;
}

/** Where a Session sits in the list ordered by last activity. */
export interface SessionPosition {
  /** The newest message's time, or the Session's creation time when it has none. */
  readonly lastActivityAt: string;
  readonly id: string;
}

/** One Session as the list reads it. */
export interface SessionListing extends SessionPosition {
  /** The Session's last message is an `error`, as a failed Run posts. */
  readonly failed: boolean;
  readonly firstUserMessage: string | null;
}

/** Paged reads of a user's Sessions and their messages. Scoped by `userId`. */
export interface ISessionReader {
  /** Sessions a user started (not a Run's), last activity first, those following `after`. */
  listSessions(
    userId: string,
    page: { readonly after: SessionPosition | null; readonly limit: number },
  ): Promise<readonly SessionListing[]>;
  /** Newest first, those older than the message `beforeId`; null when the Session has no such message. */
  listMessagesNewestFirst(
    userId: string,
    sessionId: string,
    page: { readonly beforeId: string | null; readonly limit: number },
  ): Promise<readonly Message[] | null>;
  /** Every message of the Turns with these trace ids, oldest first. */
  listMessagesByTrace(
    userId: string,
    sessionId: string,
    traceIds: readonly string[],
  ): Promise<readonly Message[]>;
  /** The Tool calls of these Turns, oldest first. */
  listToolCalls(
    userId: string,
    sessionId: string,
    turnIds: readonly string[],
  ): Promise<readonly ToolCallRecord[]>;
}

/** Read side over a user's chat history across Sessions, for Reflection. Scoped by `userId`. */
export interface IMessageLog {
  /** `chat` messages created after `since` (ISO UTC; null for all), oldest first, at most `limit`. */
  listChatSince(userId: string, since: string | null, limit: number): Promise<readonly Message[]>;
  /** Users with at least one `chat` message. */
  listUserIds(): Promise<readonly string[]>;
}
