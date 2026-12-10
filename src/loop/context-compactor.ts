import { estimateTokens, inputBudgetTokens, truncateToTokens } from "@june/core";
import type { ContextWindow, ModelMessage } from "@june/core";

import { estimateMessagesTokens, estimateMessageTokens } from "./estimate-messages.ts";

const ELIDED_PREFIX = "[result elided, ";
/** A wrapped tool result: the opening tag, the body, the closing tag (see `wrapToolResult`). */
const WRAPPED = /^(<tool_result\b[^>]*>)([\s\S]*)(<\/tool_result>)$/;

const elided = (message: Extract<ModelMessage, { role: "tool" }>): ModelMessage => ({
  role: "tool",
  callId: message.callId,
  content: `${ELIDED_PREFIX}${message.content.length} chars]`,
});

/**
 * The tool message cut to at most `tokens`: the head of its body, a note with the original size,
 * and the closing tag kept so the untrusted wrapper still closes. A stub when nothing of the body fits.
 */
function truncated(message: Extract<ModelMessage, { role: "tool" }>, tokens: number): ModelMessage {
  const [, open = "", body = message.content, close = ""] = WRAPPED.exec(message.content) ?? [];
  const note = `\n[result truncated, ${message.content.length} chars]`;
  const room = tokens - estimateTokens(open + note + close) - 1;
  const stub = elided(message);
  if (room <= 0 || estimateMessageTokens(stub) >= tokens) return stub;
  return {
    role: "tool",
    callId: message.callId,
    content: `${open}${truncateToTokens(body, room)}${note}${close}`,
  };
}

/**
 * Keeps a long Loop inside the model window without a model call: when the context passes the
 * input budget (window − reserve − offered tool definitions), the oldest tool results of the
 * current Loop become a one-line stub with their size. If the newest result alone still does not
 * fit, it is truncated (its wrapper kept) to what is left. Pure and deterministic.
 */
export class ContextCompactor {
  private readonly inputTokens: number;

  constructor(window: ContextWindow) {
    this.inputTokens = inputBudgetTokens(window);
  }

  /**
   * `loopStart` is the index of the first message of the current Loop; earlier messages are untouched.
   * `toolTokens` is the estimate of the tool definitions sent with the messages.
   */
  public compact(
    messages: readonly ModelMessage[],
    loopStart: number,
    toolTokens = 0,
  ): readonly ModelMessage[] {
    const limitTokens = this.inputTokens - toolTokens;
    if (estimateMessagesTokens(messages) <= limitTokens) return messages;
    const toolIndexes = messages.flatMap((m, i) =>
      m.role === "tool" && i >= loopStart ? [i] : [],
    );
    const newest = toolIndexes.at(-1);
    const older = this.elideOldest(messages, toolIndexes.slice(0, -1), limitTokens);
    return newest === undefined ? older : this.truncateNewest(older, newest, limitTokens);
  }

  /** Tokens the messages and tool definitions still exceed the input budget by; 0 when they fit. */
  public overBy(messages: readonly ModelMessage[], toolTokens = 0): number {
    return Math.max(0, estimateMessagesTokens(messages) + toolTokens - this.inputTokens);
  }

  private elideOldest(
    messages: readonly ModelMessage[],
    indexes: readonly number[],
    limitTokens: number,
  ): readonly ModelMessage[] {
    return indexes.reduce<{ out: readonly ModelMessage[]; total: number }>(
      ({ out, total }, index) => {
        const message = out[index];
        if (
          total <= limitTokens ||
          message?.role !== "tool" ||
          message.content.startsWith(ELIDED_PREFIX)
        )
          return { out, total };
        const stub = elided(message);
        return {
          out: out.with(index, stub),
          total: total + estimateMessageTokens(stub) - estimateMessageTokens(message),
        };
      },
      { out: messages, total: estimateMessagesTokens(messages) },
    ).out;
  }

  private truncateNewest(
    messages: readonly ModelMessage[],
    index: number,
    limitTokens: number,
  ): readonly ModelMessage[] {
    const total = estimateMessagesTokens(messages);
    const message = messages[index];
    if (
      total <= limitTokens ||
      message?.role !== "tool" ||
      message.content.startsWith(ELIDED_PREFIX)
    )
      return messages;
    const room = estimateMessageTokens(message) - (total - limitTokens);
    return messages.with(index, truncated(message, room));
  }
}
