/**
 * How a thread's log is put together, the same for what shows it and what counts in it. Plain data
 * in and out: nothing here reads React, the client or the clock.
 */
import type { Approval } from "@june/contracts/approvals";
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

/** The stored messages with this page's Turns among them, and the asks as they stand. */
export const shownLog = ({
  messages,
  turns,
  approvals,
  answers,
}: ThreadLogInput): readonly ShownMessage[] =>
  withAsks(withTurns(messages, turns), approvals, answers);

export function threadLog(input: ThreadLogInput): { readonly rows: readonly Row[] } {
  return { rows: toRows(shownLog(input)) };
}
