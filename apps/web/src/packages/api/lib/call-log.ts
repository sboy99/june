/** A Turn's Tool calls as June stores them. */

import { type ToolCall, toolCallSchema } from "@june/contracts/threads";
import {
  recordedOutcome,
  recordedVerdict,
  type ToolVerdict,
  UNRUN_OUTCOME,
} from "@june/contracts/tool-calls";

export type CallEvent =
  | {
      readonly type: "tool_call";
      readonly callId: string;
      readonly tool: string;
      readonly args: Readonly<Record<string, unknown>>;
      readonly gate2: ToolVerdict;
    }
  | {
      readonly type: "tool_result";
      readonly callId: string;
      /** False when the call never reached its tool. */
      readonly ran: boolean;
      readonly ok: boolean;
      readonly output: string;
    };

function started({ callId, tool, args, gate2 }: CallEvent & { type: "tool_call" }) {
  const verdict = recordedVerdict(gate2);
  const call = { callId, parentCallId: null, tool, args: { ...args }, verdict, ...UNRUN_OUTCOME };
  return toolCallSchema.parse(call);
}

export function createCallLog() {
  let calls: readonly ToolCall[] = [];

  return {
    calls: () => calls,
    record(event: CallEvent): void {
      if (event.type === "tool_call") {
        calls = [...calls, started(event)];
        return;
      }
      const outcome = recordedOutcome(event);
      calls = calls.map((call) => (call.callId === event.callId ? { ...call, ...outcome } : call));
    },
  };
}
