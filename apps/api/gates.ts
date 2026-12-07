import type { IGuard, ITracer } from "@june/core";
import { safeErrorText } from "@june/core";
import { StreamBlockedError, type StreamGuard } from "@june/guard";
import { TurnFailure, type TurnGates } from "./turn.ts";

/** Adapts Gate 1 (an `IGuard`) to the Turn's `input` seam. */
export function inputGate(guard: IGuard): TurnGates["input"] {
  return async (content, envelope) => {
    const verdict = await guard.check({ gate: 1, envelope, content });
    switch (verdict.action) {
      case "allow":
        return { action: "allow", text: content, redactions: [] };
      case "redact":
        return { action: "allow", text: verdict.content, redactions: verdict.redactions };
      case "deny":
        return { action: "deny", message: verdict.reason };
      case "ask":
        return { action: "deny", message: verdict.reason };
    }
  };
}

/** Adapts Gate 4 (`StreamGuard`) to the Turn's `reply` seam: a cut stream becomes `gate4_blocked`. */
export function replyGate(streamGuard: StreamGuard, tracer: ITracer): TurnGates["reply"] {
  return async function* (stream, envelope) {
    const span = tracer.startSpan("gate4", { traceId: envelope.traceId });
    try {
      yield* streamGuard.guard(stream, envelope);
    } catch (error) {
      span.setError(safeErrorText(error));
      if (error instanceof StreamBlockedError) {
        throw new TurnFailure("gate4_blocked", error.message);
      }
      throw error;
    } finally {
      span.end();
    }
  };
}
