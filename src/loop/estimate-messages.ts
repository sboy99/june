import { estimateTokens } from "@june/core";
import type { ModelMessage } from "@june/core";

/** Estimated tokens of one message, counting the tool calls an assistant message carries. */
export function estimateMessageTokens(message: ModelMessage): number {
  const calls =
    message.role === "assistant" && message.toolCalls ? JSON.stringify(message.toolCalls) : "";
  return estimateTokens(message.content + calls);
}

export function estimateMessagesTokens(messages: readonly ModelMessage[]): number {
  return messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
}
