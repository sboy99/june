import type { Attachment } from "@june/contracts/threads";
import { askedOf } from "./asks.ts";
import type { ShownCall } from "./live-calls.ts";
import type { ShownMessage } from "./rows.ts";
import { createStopSwitch, type StopSwitch } from "./stop-switch.ts";

const STOP_LOST = "June didn't get the Stop. Press it again.";

/** One message sent from this page and June's answer to it, as far as it has arrived. */
export type Turn = {
  /** The client's id for it, until the stored messages stand in for it. */
  readonly id: string;
  readonly text: string;
  readonly attachments?: readonly Attachment[] | undefined;
  readonly sentAt: string;
  readonly status: "sending" | "streaming" | "done" | "failed" | "stopped";
  /** The server's id for the Turn, once it has acknowledged the message. */
  readonly traceId?: string;
  readonly reply: string;
  readonly calls: readonly ShownCall[];
  readonly repliedAt?: string;
  /** What June warned of while answering. */
  readonly warnings: readonly Warning[];
  /** Why it ended short: it failed, or the user stopped it. */
  readonly failure?: Failure;
  /** Carries a press of Stop to the run. */
  readonly stop: StopSwitch;
  /** When a Stop last failed to reach June. */
  readonly stopLostAt?: string;
};

export type Warning = { readonly message: string; readonly at: string };

export type Failure = {
  readonly message: string;
  readonly at: string;
  /** June was not heard to have the message, so it is sent again under the same key. */
  readonly unsent: boolean;
};

export const isBusy = (turn: Turn) => turn.status === "sending" || turn.status === "streaming";

/** Busy with no words yet and no tool running: what is left is the model at work. */
const isThinking = (turn: Turn) =>
  isBusy(turn) && !turn.reply && !turn.calls.some(({ running }) => running);

export function newTurn(text: string, attachments?: readonly Attachment[], id = newId()): Turn {
  return {
    id,
    text,
    attachments,
    sentAt: new Date().toISOString(),
    status: "sending",
    reply: "",
    calls: [],
    warnings: [],
    stop: createStopSwitch(),
  };
}

// Not `randomUUID`, which a page served over plain HTTP from another machine does not have.
const newId = () => `client-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/**
 * True once the stored log holds all this Turn has to show. A failed one does when June finished the
 * reply all the same, as after a dropped line.
 */
function isStored(turn: Turn, stored: readonly ShownMessage[]) {
  if (turn.status === "failed") {
    return stored.some(
      ({ traceId, role, kind, partial }) =>
        traceId === turn.traceId && role === "assistant" && kind === "chat" && partial === false,
    );
  }
  if (turn.status !== "done") return false;
  return stored.some(
    ({ traceId, role }) => traceId === turn.traceId && (!turn.reply || role === "assistant"),
  );
}

function messagesOf(turn: Turn): readonly ShownMessage[] {
  const { id, text, sentAt, status, traceId = id, reply, repliedAt = sentAt } = turn;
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
    thinking: isThinking(turn),
    toolCalls: calls,
  };
  const alert = alertOf(turn);
  const error: ShownMessage | undefined = alert && {
    id: `${id}-error`,
    traceId,
    role: "assistant",
    kind: "error",
    content: alert.message,
    createdAt: alert.at,
    ...(status === "failed" ? { retryTurn: id } : {}),
  };
  // With no words yet, the reply is there to say she is thinking or to hang her calls' rows on.
  const answered = reply !== "" || calls.length > 0 || isThinking(turn);
  return [asked, ...(answered ? [answer] : []), ...warningsOf(turn), ...(error ? [error] : [])];
}

/** What June warned of on the stream. */
function heardOf({ id, warnings }: Turn) {
  return warnings.map(({ message, at }, index) => ({
    key: `${id}-warn-${index}`,
    content: message,
    at,
  }));
}

/** A warning for each call a scheduled run was refused because it could not ask. */
function refusedOf({ id, calls }: Turn) {
  return calls.flatMap((call) => {
    if (call.unattendedAt === undefined) return [];
    const { verb, target } = askedOf(call);
    return {
      key: `${id}-warn-${call.callId}`,
      content: `A scheduled run wanted to ${verb.toLowerCase()} ${target}. It can't ask you, so it was denied.`,
      at: call.unattendedAt,
    };
  });
}

/** The Turn's WARN rows. */
function warningsOf(turn: Turn): readonly ShownMessage[] {
  const { id, traceId = id } = turn;
  return [...heardOf(turn), ...refusedOf(turn)].map(({ key, content, at }) => ({
    id: key,
    traceId,
    role: "assistant",
    kind: "warn",
    content,
    createdAt: at,
  }));
}

/** What the Turn's ERROR row says, if it has one. */
function alertOf(turn: Turn) {
  const { failure, stopLostAt } = turn;
  if (failure) return failure;
  return stopLostAt && isBusy(turn) ? { message: STOP_LOST, at: stopLostAt } : undefined;
}

/**
 * Where a Turn's rows go among `rows`, none of which are its own: at the end, unless it ended short
 * before the log heard of it and later messages have been stored since.
 */
function placeOf(turn: Turn, rows: readonly ShownMessage[]) {
  if (isBusy(turn)) return rows.length;
  const later = rows.findIndex(({ createdAt }) => createdAt > turn.sentAt);
  return later < 0 ? rows.length : later;
}

/** `rows` with the Turn's own in place of what the log holds of it. */
function withTurn(rows: readonly ShownMessage[], turn: Turn): readonly ShownMessage[] {
  // A warning the log holds stays, unless this page heard the Turn's warnings itself.
  const own = (row: ShownMessage) =>
    row.traceId === (turn.traceId ?? turn.id) &&
    (row.kind !== "warn" || warningsOf(turn).length > 0);
  const stored = rows.findIndex(own);
  const others = rows.filter((row) => !own(row));
  const at = stored < 0 ? placeOf(turn, others) : stored;
  return [...others.slice(0, at), ...messagesOf(turn), ...others.slice(at)];
}

/**
 * The stored messages of these Turns under the keys their rows had while live, so that no row is
 * taken down and put up again, which would move the reader.
 */
function withLiveKeys(rows: readonly ShownMessage[], turns: readonly Turn[]) {
  if (turns.length === 0) return rows;
  const ids = new Map(turns.map((turn) => [turn.traceId, turn.id]));
  return rows.map((row) => {
    const id = row.kind === "chat" ? ids.get(row.traceId) : undefined;
    return id ? { ...row, rowKey: `${id}-${row.role === "user" ? "you" : "reply"}` } : row;
  });
}

/** `rows` with a settled Turn's warnings after its messages, where the log holds none of its own. */
function withWarnings(rows: readonly ShownMessage[], turn: Turn): readonly ShownMessage[] {
  const own = (row: ShownMessage) => row.traceId === turn.traceId;
  if (rows.some((row) => own(row) && row.kind === "warn")) return rows;
  const end = rows.findLastIndex(own) + 1;
  return [...rows.slice(0, end), ...warningsOf(turn), ...rows.slice(end)];
}

/**
 * The stored messages with this page's Turns among them. A Turn stands in for its stored messages
 * until the log holds all of them, so that no row shows twice. A stopped one always does.
 */
export function withTurns(
  stored: readonly ShownMessage[],
  turns: readonly Turn[],
): readonly ShownMessage[] {
  const settled = turns.filter((turn) => isStored(turn, stored));
  const live = turns.filter((turn) => !settled.includes(turn));
  return live.reduce(withTurn, settled.reduce(withWarnings, withLiveKeys(stored, settled)));
}
