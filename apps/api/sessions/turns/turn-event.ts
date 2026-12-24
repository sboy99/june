import { askWords } from "@june/contracts/ask-words";
import type { Envelope } from "@june/core";
import type { TurnOutput } from "@june/turn";

import type { TurnEvent } from "./events.ts";

/** The SSE event for one thing a Turn produced; undefined when the client is not told. */
export function toTurnEvent(envelope: Envelope, output: TurnOutput): TurnEvent | undefined {
  switch (output.type) {
    case "turn_started":
      return {
        event: "meta",
        data: {
          sessionId: envelope.sessionId,
          turnId: output.turnId,
          traceId: envelope.traceId,
          tools: output.tools.map((spec) => spec.name),
        },
      };
    case "delta":
      return { event: "delta", data: { text: output.text } };
    case "thinking":
      return { event: "thinking", data: {} };
    case "tool_call":
      return {
        event: "tool_call",
        data: {
          callId: output.call.callId,
          tool: output.call.toolName,
          args: { ...output.call.args },
        },
      };
    case "tool_result":
      return {
        event: "tool_result",
        data: { callId: output.callId, ok: output.result.ok, output: output.result.output },
      };
    case "approval_requested":
      return {
        event: "approval_required",
        data: {
          approvalId: output.approvalId,
          callId: output.callId,
          tool: output.toolName,
          args: { ...output.args },
          ...askWords(output.toolName, output.args),
        },
      };
    case "approval_decided":
    // The closing event carries what `done` says, once the reply is stored.
    case "done":
      return undefined;
  }
}
