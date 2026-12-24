import type { ShownCall } from "./live-calls.ts";
import type { ShownMessage } from "./rows.ts";

/** One message sent from this page and June's answer to it, as far as it has arrived. */
export type Turn = {
  /** The client's id for it, until the stored messages stand in for it. */
  readonly id: string;
  readonly text: string;
  readonly sentAt: string;
  readonly status: "sending" | "streaming" | "done" | "failed";
  /** The server's id for the Turn, once it has acknowledged the message. */
  readonly traceId?: string;
  readonly reply: string;
  readonly calls: readonly ShownCall[];
  readonly repliedAt?: string;
  readonly failure?: Failure;
};

export type Failure = {
  readonly message: string;
  readonly at: string;
  /** The message may never have arrived, so it is sent again under the same key. */
  readonly unsent: boolean;
};

export const isBusy = (turn: Turn) => turn.status === "sending" || turn.status === "streaming";

export function newTurn(text: string, id = newId()): Turn {
  return { id, text, sentAt: new Date().toISOString(), status: "sending", reply: "", calls: [] };
}

// Not `randomUUID`, which a page served over plain HTTP from another machine does not have.
const newId = () => `client-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/** True once the stored log holds all this Turn has to show. */
function isStored(turn: Turn, stored: readonly ShownMessage[]) {
  if (turn.status !== "done") return false;
  return stored.some(
    ({ traceId, role }) => traceId === turn.traceId && (!turn.reply || role === "assistant"),
  );
}

function messagesOf(turn: Turn): readonly ShownMessage[] {
  const { id, text, sentAt, status, traceId = id, reply, repliedAt = sentAt, failure } = turn;
  const { calls } = turn;
  const chat = { kind: "chat", traceId } as const;
  const asked: ShownMessage = {
    ...chat,
    id: `${id}-you`,
    role: "user",
    content: text,
    createdAt: sentAt,
  };
  const answer: ShownMessage = {
    ...chat,
    id: `${id}-reply`,
    role: "assistant",
    content: reply,
    createdAt: repliedAt,
    streaming: status === "streaming",
    toolCalls: calls,
  };
  const error: ShownMessage | undefined = failure && {
    id: `${id}-error`,
    traceId,
    role: "assistant",
    kind: "error",
    content: failure.message,
    createdAt: failure.at,
    retryTurn: id,
  };
  // With calls and no words yet, the reply is there to hang their rows on.
  const answered = reply !== "" || calls.length > 0;
  return [asked, ...(answered ? [answer] : []), ...(error ? [error] : [])];
}

/**
 * The stored messages with this page's Turns after them. A Turn stands in for its stored messages
 * until the log holds all of them, so that no row shows twice.
 */
export function withTurns(
  stored: readonly ShownMessage[],
  turns: readonly Turn[],
): readonly ShownMessage[] {
  const live = turns.filter((turn) => !isStored(turn, stored));
  if (live.length === 0) return stored;
  const replaced = new Set(live.map((turn) => turn.traceId));
  return [...stored.filter(({ traceId }) => !replaced.has(traceId)), ...live.flatMap(messagesOf)];
}
