import type { IGuard } from "@june/core";
import type { TurnGates } from "./turn.ts";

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
