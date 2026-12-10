import { estimateTokens } from "./estimate-tokens.ts";
import type { Message } from "./session.ts";

/**
 * Groups messages into Turns: a user message plus the assistant reply that follows it.
 * A trailing user message with no reply is its own Turn; a leading assistant message
 * with no user message before it is also its own Turn. Empty messages are skipped.
 */
function groupTurns(messages: readonly Message[]): Message[][] {
  const turns: Message[][] = [];
  for (const message of messages) {
    if (message.content === "") continue;
    const current = turns.at(-1);
    const startsNewTurn = message.role === "user" || current === undefined;
    if (startsNewTurn) turns.push([message]);
    else current.push(message);
  }
  return turns;
}

const turnTokens = (turn: readonly Message[]): number =>
  turn.reduce((sum, message) => sum + estimateTokens(message.content), 0);

/**
 * The newest whole Turns that fit `budgetTokens`, oldest first. Turns are dropped whole,
 * oldest first; the first Turn (walking back from the newest) that does not fit ends the
 * window, so an oversized Turn is dropped, never truncated, and nothing older is kept past it.
 */
export function selectHistoryWindow(messages: readonly Message[], budgetTokens: number): Message[] {
  return splitAtWindow(messages, budgetTokens).kept.flat();
}

/** All Turns, split into those older than the window and those in it (both oldest first). */
function splitAtWindow(
  messages: readonly Message[],
  budgetTokens: number,
): { dropped: Message[][]; kept: Message[][] } {
  const turns = groupTurns(messages);
  let used = 0;
  let start = turns.length;
  while (start > 0) {
    used += turnTokens(turns[start - 1]!);
    if (used > budgetTokens) break;
    start -= 1;
  }
  return { dropped: turns.slice(0, start), kept: turns.slice(start) };
}

/**
 * The Turns after `afterTurnId` (null: from the start) up to and including `throughTurnId`, oldest
 * first. Empty when `throughTurnId` is unknown or not later than `afterTurnId`.
 */
export function turnsBetween(
  messages: readonly Message[],
  afterTurnId: string | null,
  throughTurnId: string,
): Message[][] {
  const turns = groupTurns(messages);
  const indexOf = (id: string): number => turns.findIndex((turn) => turn[0]!.id === id);
  const through = indexOf(throughTurnId);
  if (through < 0) return [];
  return turns.slice(afterTurnId === null ? 0 : indexOf(afterTurnId) + 1, through + 1);
}

/**
 * The Turns that fell out of the window of `budgetTokens` and are newer than `throughTurnId`, the
 * last Turn a Session summary already covers (null: none yet). Oldest first; a Turn's id is the id
 * of its first message (the user message).
 */
export function turnsToSummarize(
  messages: readonly Message[],
  budgetTokens: number,
  throughTurnId: string | null,
): Message[][] {
  const { dropped } = splitAtWindow(messages, budgetTokens);
  if (throughTurnId === null) return dropped;
  const covered = dropped.findIndex((turn) => turn[0]!.id === throughTurnId);
  if (covered >= 0) return dropped.slice(covered + 1);
  // The summary's last Turn is not among the dropped ones: it is in the window already, so nothing new fell out.
  return messages.some((m) => m.id === throughTurnId) ? [] : dropped;
}
