/**
 * How a thread's log is put together, the same for what shows it and what counts in it. Plain data
 * in and out: nothing here reads React, the client or the clock.
 */
import type { Approval } from "@june/contracts/approvals";
import type { AlertKind } from "@june/contracts/threads";
import { type GivenAnswers, withAsks } from "./asks-view.ts";
import { withTurns } from "./merge-turns.ts";
import { type Row, type ShownMessage, toRows } from "./rows.ts";
import type { TurnState } from "./turns.ts";

export type ThreadLogInput = {
  /** The stored messages, oldest first. */
  readonly messages: readonly ShownMessage[];
  /** The Turns sent from this page. */
  readonly turns: readonly TurnState[];
  readonly approvals?: readonly Approval[] | undefined;
  /** The answers given here. */
  readonly answers?: GivenAnswers | undefined;
};

/** A warning or error row: where it is, and when it was said. */
export type Notice = { readonly kind: AlertKind; readonly rowKey: string; readonly at: string };

export type ThreadLog = {
  readonly rows: readonly Row[];
  /** In the order of their rows. */
  readonly notices: readonly Notice[];
  /** An ask of this thread waits for the user. */
  readonly asking: boolean;
};

function noticeOf(row: Row): readonly Notice[] {
  if (row.type !== "message") return [];
  const { kind, createdAt } = row.message;
  return kind === "warn" || kind === "error" ? [{ kind, rowKey: row.key, at: createdAt }] : [];
}

/** The stored messages with this page's Turns among them, and the asks as they stand. */
export function threadLog({ messages, turns, approvals, answers }: ThreadLogInput): ThreadLog {
  const rows = toRows(withAsks(withTurns(messages, turns), approvals, answers));
  const asking = rows.some(({ type }) => type === "ask");
  return { rows, notices: rows.flatMap(noticeOf), asking };
}
