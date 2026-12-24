import type { StreamEventInput } from "@june/contracts/stream";
import { ModelError } from "@june/errors";
import { LoopFailure } from "@june/loop";
import { ReplyBlockedError } from "@june/turn";

export type TurnErrorCode = Extract<StreamEventInput, { type: "error" }>["code"];

/** How a chat Turn ended: the error code the client is told. */
export class TurnFailure extends Error {
  constructor(
    readonly code: TurnErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "TurnFailure";
  }
}

export const SAFE_MESSAGES: Record<TurnErrorCode, string> = {
  model_unavailable: "The model is unavailable right now.",
  gate4_blocked: "The reply was blocked by a safety check.",
  tool_failed: "A tool call failed unexpectedly.",
  internal: "Something went wrong.",
};

/** Maps anything thrown during a Turn to the failure the client is told about. */
export function toFailure(error: unknown): TurnFailure {
  if (error instanceof TurnFailure) return error;
  if (error instanceof ReplyBlockedError) return new TurnFailure("gate4_blocked", error.message);
  if (error instanceof ModelError) return new TurnFailure("model_unavailable", error.message);
  if (error instanceof LoopFailure) return new TurnFailure("tool_failed", error.message);
  return new TurnFailure("internal", "internal error");
}
