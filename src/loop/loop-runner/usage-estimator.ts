import type { ModelMessage, ModelUsage } from "@june/core";

import { estimateMessagesTokens } from "../estimate-messages.ts";
import type { PendingCall } from "./types.ts";

/** Adds up and estimates token usage for a Loop's Steps. */
export class UsageEstimator {
  public add(a: ModelUsage, b: ModelUsage): ModelUsage {
    return {
      inputTokens: a.inputTokens + b.inputTokens,
      outputTokens: a.outputTokens + b.outputTokens,
    };
  }

  /** Token counts for a Step the provider reported no usage for: chars/4 over what was sent and received. */
  public estimate(
    messages: readonly ModelMessage[],
    text: string,
    calls: readonly PendingCall[],
  ): ModelUsage {
    const output: ModelMessage = {
      role: "assistant",
      content: text,
      toolCalls: calls.map((c) => c.call),
    };
    return {
      inputTokens: estimateMessagesTokens(messages),
      outputTokens: estimateMessagesTokens([output]),
    };
  }
}
