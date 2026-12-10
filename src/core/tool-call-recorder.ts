import type { IClock } from "./clock.ts";
import type { Envelope } from "./envelope.ts";
import type { LoopEvent } from "./loop.ts";
import type { IToolCallRepository } from "./tool-calls.ts";

/** A stored call starts at no cost; its outcome carries the cost. */
const UNRUN_COST_USD = 0;

/** Where a Loop's Tool calls are stored and under which Turn message and parent call. */
export interface ToolCallScope {
  readonly envelope: Envelope;
  readonly messageId: string;
  /** The parent's `delegate_task` call for a sub-agent's Loop; else null. */
  readonly parentToolCallId: string | null;
}

/** Stores the `tool_call` and `tool_result` events of one Loop as `tool_calls` rows. */
export interface ToolCallRecorder {
  record(event: LoopEvent): Promise<void>;
}

/** One recorder per Loop run: it remembers which row each call id maps to. */
export function createToolCallRecorder(
  toolCalls: IToolCallRepository,
  clock: IClock,
  { envelope, messageId, parentToolCallId }: ToolCallScope,
): ToolCallRecorder {
  const rowIds = new Map<string, string>();
  return {
    async record(event) {
      if (event.type === "tool_call") {
        rowIds.set(event.call.callId, event.recordId);
        await toolCalls.insert({
          id: event.recordId,
          userId: envelope.userId,
          sessionId: envelope.sessionId,
          messageId,
          parentToolCallId,
          callId: event.call.callId,
          tool: event.call.toolName,
          args: event.call.args,
          verdict: event.verdict,
          ok: null,
          output: null,
          costUsd: UNRUN_COST_USD,
          traceId: envelope.traceId,
          createdAt: clock.now().toISOString(),
        });
      } else if (event.type === "tool_result" && event.ran) {
        const rowId = rowIds.get(event.callId);
        if (rowId)
          await toolCalls.recordOutcome(envelope.userId, rowId, {
            ...event.result,
            costUsd: event.costUsd ?? 0,
          });
      }
    },
  };
}
