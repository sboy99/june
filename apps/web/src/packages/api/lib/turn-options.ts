// The options of a Turn, apart from `client.ts` so the HTTP adapter can use them without a cycle.

import type { Attachment } from "@june/contracts/threads";

export interface SendMessageInput {
  readonly text: string;
  /** What goes with the message, beside its words. The server does not read these yet. */
  readonly attachments?: readonly Attachment[];
  /** A repeated key starts no new Turn: `stream` replays the one it started. */
  readonly idempotencyKey?: string;
}

export interface SendOptions {
  /** Aborting it drops the request. `cancel` is what stops the Turn. */
  readonly signal?: AbortSignal;
}

export interface StreamOptions {
  /** Yield only the events after this id. */
  readonly lastEventId?: number;
  /** Aborting it ends the iteration without an error. `cancel` is what stops the Turn. */
  readonly signal?: AbortSignal;
}
