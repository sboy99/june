import type { ModelMessage } from "@june/core";
import { estimateMessageTokens, estimateMessagesTokens } from "./estimate-messages.ts";

export interface ContextCompactorOptions {
  /** Context window of the model, in tokens. */
  readonly windowTokens: number;
  /** Fraction of the window above which old tool results are elided. */
  readonly threshold: number;
}

const ELIDED_PREFIX = "[result elided, ";

/**
 * Keeps a long Loop inside the model window without a model call: when the context passes the
 * threshold, the oldest tool results of the current Loop become a one-line stub with their size.
 * The newest tool result is never elided. Pure and deterministic.
 */
export class ContextCompactor {
  private readonly limitTokens: number;

  constructor(options: ContextCompactorOptions) {
    this.limitTokens = options.windowTokens * options.threshold;
  }

  /** `loopStart` is the index of the first message of the current Loop; earlier messages are untouched. */
  compact(messages: readonly ModelMessage[], loopStart: number): readonly ModelMessage[] {
    let total = estimateMessagesTokens(messages);
    if (total <= this.limitTokens) return messages;
    const toolIndexes = messages.flatMap((m, i) => (m.role === "tool" && i >= loopStart ? [i] : []));
    const elidable = toolIndexes.slice(0, -1);
    const out = [...messages];
    for (const index of elidable) {
      if (total <= this.limitTokens) break;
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
