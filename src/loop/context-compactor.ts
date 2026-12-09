import { inputBudgetTokens } from "@june/core";
import type { ContextWindow, ModelMessage } from "@june/core";
import { estimateMessageTokens, estimateMessagesTokens } from "./estimate-messages.ts";

const ELIDED_PREFIX = "[result elided, ";

/**
 * Keeps a long Loop inside the model window without a model call: when the context passes the
 * input budget (window − reserve − offered tool definitions), the oldest tool results of the current Loop become a one-line stub with their size.
 * The newest tool result is never elided. Pure and deterministic.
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
  compact(messages: readonly ModelMessage[], loopStart: number, toolTokens = 0): readonly ModelMessage[] {
    const limitTokens = this.inputTokens - toolTokens;
    let total = estimateMessagesTokens(messages);
    if (total <= limitTokens) return messages;
    const toolIndexes = messages.flatMap((m, i) => (m.role === "tool" && i >= loopStart ? [i] : []));
    const elidable = toolIndexes.slice(0, -1);
    const out = [...messages];
    for (const index of elidable) {
      if (total <= limitTokens) break;
      const message = out[index];
      if (message?.role !== "tool" || message.content.startsWith(ELIDED_PREFIX)) continue;
      const stub: ModelMessage = {
        role: "tool",
        callId: message.callId,
        content: `${ELIDED_PREFIX}${message.content.length} chars]`,
      };
      total += estimateMessageTokens(stub) - estimateMessageTokens(message);
      out[index] = stub;
    }
    return out;
  }
}
