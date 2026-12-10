import type { ModelUsage, StopReason } from "@june/core";

import type { TurnErrorCode } from "./errors.ts";

export type TurnEvent =
  /** `tools`: names of the tool definitions offered to the model this Turn (toolset selection); absent on a replay. */
  | {
      readonly event: "meta";
      readonly data: {
        sessionId: string;
        turnId: string;
        traceId: string;
        tools?: readonly string[];
      };
    }
  | { readonly event: "delta"; readonly data: { text: string } }
  /** The model is reasoning. Carries no text; the reasoning itself is never sent. */
  | { readonly event: "thinking"; readonly data: Record<string, never> }
  | {
      readonly event: "tool_call";
      readonly data: {
        callId: string;
        tool: string;
        args: Record<string, unknown>;
      };
    }
  | {
      readonly event: "tool_result";
      readonly data: { callId: string; ok: boolean; output: string };
    }
  /** The Loop waits for `POST /approvals/:approvalId`. `args` are the stored form (redacted, capped). */
  | {
      readonly event: "approval_required";
      readonly data: {
        approvalId: string;
        callId: string;
        tool: string;
        args: Record<string, unknown>;
      };
    }
  | {
      readonly event: "done";
      readonly data: {
        model: string;
        usage: ModelUsage;
        partial: false;
        stopReason: StopReason;
        steps: number;
      };
    }
  | {
      readonly event: "error";
      readonly data: { code: TurnErrorCode; message: string };
    };
