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
  const kept: Message[][] = [];
  let used = 0;
  for (const turn of groupTurns(messages).reverse()) {
    used += turnTokens(turn);
    if (used > budgetTokens) break;
    kept.unshift(turn);
  }
  return kept.flat();
}
