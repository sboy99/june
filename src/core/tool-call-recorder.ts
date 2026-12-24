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

/**
 * The stored `ok` and `output` of a call's result, both null when it never ran. June passes
 * `recordedOutcome` of `@june/contracts/tool-calls`, which core cannot import.
 */
export type OutcomeRule = (result: {
  readonly ran: boolean;
  readonly ok: boolean;
  readonly output: string;
}) =>
  { readonly ok: boolean; readonly output: string } | { readonly ok: null; readonly output: null };

/** Stores the `tool_call` and `tool_result` events of one Loop as `tool_calls` rows. */
export interface ToolCallRecorder {
  record(event: LoopEvent): Promise<void>;
}

/** One recorder per Loop run: it remembers which row each call id maps to. */
export function createToolCallRecorder(
  toolCalls: IToolCallRepository,
  clock: IClock,
  { envelope, messageId, parentToolCallId }: ToolCallScope,
  outcomeOf: OutcomeRule,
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
      } else if (event.type === "tool_result") {
        const outcome = outcomeOf({ ran: event.ran, ...event.result });
        const rowId = rowIds.get(event.callId);
        if (rowId && outcome.ok !== null)
          await toolCalls.recordOutcome(envelope.userId, rowId, {
            ...outcome,
            costUsd: event.costUsd ?? 0,
          });
      }
    },
  };
}
