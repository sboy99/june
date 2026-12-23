import type { SessionId } from "@june/contracts/ids";
import type { StreamEvent } from "@june/contracts/stream";
import type { CreateSessionResponse, MessagePage, ThreadPage } from "@june/contracts/threads";

export interface PageQuery {
  /** The `nextCursor` of the page before. */
  readonly cursor?: string;
  /** 50 when absent, never more than 100. */
  readonly limit?: number;
}

export interface SendMessageInput {
  readonly text: string;
  /** A repeated key starts no new Turn: `stream` replays the one it started. */
  readonly idempotencyKey?: string;
}

export interface SendOptions {
  /** Aborting it aborts the Turn. */
  readonly signal?: AbortSignal;
}

export interface StreamOptions {
  /** Yield only the events after this id. */
  readonly lastEventId?: number;
  /** Aborting it aborts the Turn and ends the iteration without an error. */
  readonly signal?: AbortSignal;
}

/**
 * Everything the app can ask of June. Methods reject, and `stream` throws, with a `JuneError`.
 * A thread is a Session on the server.
 */
export interface JuneClient {
  readonly threads: {
    /** Last activity first. */
    list(query?: PageQuery): Promise<ThreadPage>;
    create(): Promise<CreateSessionResponse>;
  };
  readonly messages: {
    /** Newest first. */
    list(threadId: SessionId, query?: PageQuery): Promise<MessagePage>;
    /** Starts a Turn; read its events with `stream`. */
    send(threadId: SessionId, input: SendMessageInput, options?: SendOptions): Promise<void>;
  };
  /** The events of the Turn `send` last started on the thread. */
  stream(threadId: SessionId, options?: StreamOptions): AsyncIterable<StreamEvent>;
}
