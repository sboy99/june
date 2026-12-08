import type { ToolCall } from "./tool.ts";

/** JSON with object keys sorted at every depth, so equal values always serialise identically. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

/** The one canonical form of a Tool call; Gate 2 hashes and checks this and nothing else. */
export function canonicalToolCall(call: ToolCall): string {
  return canonicalJson({ callId: call.callId, toolName: call.toolName, args: call.args });
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== "object") return value;
  const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return Object.fromEntries(entries.map(([key, inner]) => [key, sortKeys(inner)]));
}
