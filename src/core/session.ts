import type { NewJob } from "./jobs.ts";

export type Channel = "api" | "cli" | "scheduler";

/** `scheduled_result` marks a Run's result delivered into the Session its Schedule was created in. */
export type MessageKind = "chat" | "scheduled_result";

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

/** Read side over a user's chat history across Sessions, for Reflection. Scoped by `userId`. */
export interface IMessageLog {
  /** `chat` messages created after `since` (ISO UTC; null for all), oldest first, at most `limit`. */
  listChatSince(userId: string, since: string | null, limit: number): Promise<readonly Message[]>;
  /** Users with at least one `chat` message. */
  listUserIds(): Promise<readonly string[]>;
}
