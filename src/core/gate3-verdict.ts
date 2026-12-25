import type { GateVerdict } from "./guard.ts";

/**
 * Gate 3's verdict over the parts of one write: `deny` if it refused any (it asks no one, so an
 * `ask` is a refusal), else `redact` if it changed any.
 */
export function gate3Verdict(parts: readonly GateVerdict[]): Exclude<GateVerdict, "ask"> {
  if (parts.some((part) => part === "deny" || part === "ask")) return "deny";
  return parts.includes("redact") ? "redact" : "allow";
}
