import type { Envelope, ILogger, IToolCallRepository, Message, ToolQuery } from "@june/core";
import { safeErrorText } from "@june/core";

/**
 * Builds what toolset selection matches on: the new message and the previous Turn's, and the tools
 * the previous Turn called. A failure to read those calls only loses the carry-over.
 */
export class ToolQueryBuilder {
  constructor(
    private readonly toolCalls: IToolCallRepository,
    private readonly logger?: ILogger,
  ) {}

  public async build(
    envelope: Envelope,
    history: readonly Message[],
    text: string,
  ): Promise<ToolQuery> {
    const previous = history.findLast((m) => m.role === "user");
    if (!previous) return { text };
    const calls = await this.toolCalls
      .listBySession(envelope.userId, envelope.sessionId)
      .catch((error: unknown) => {
        this.logger?.warn("tools.carry_over_failed", {
          error: safeErrorText(error),
        });
        return [];
      });
    const calledTools = calls
      .filter((c) => c.messageId === previous.id && c.parentToolCallId === null)
      .map((c) => c.tool);
    return { text, previous: previous.content, calledTools };
  }
}
