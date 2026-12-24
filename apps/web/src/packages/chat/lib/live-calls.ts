import type { StreamEvent } from "@june/contracts/stream";
import type { ToolCall } from "@june/contracts/threads";

/** A call as a row shows it: a stored one, or one that has no result yet. */
export type ShownCall = ToolCall & { readonly running?: boolean };

type CallEvent = Extract<StreamEvent, { type: "tool_call" | "approval_required" | "tool_result" }>;

const started = ({ type, callId, tool, args }: Exclude<CallEvent, { type: "tool_result" }>) => ({
  callId,
  parentCallId: null,
  tool,
  args,
  verdict: type === "approval_required" ? ("ask" as const) : ("allow" as const),
  ok: null,
  output: null,
  running: true,
});

/** The Turn's calls with this event in them. */
export function withCall(calls: readonly ShownCall[], event: CallEvent): readonly ShownCall[] {
  if (event.type === "tool_result") {
    const { callId, ok, output } = event;
    return calls.map((call) =>
      call.callId === callId ? { ...call, ok, output, running: false } : call,
    );
  }
  const next = started(event);
  const known = calls.some((call) => call.callId === next.callId);
  return known
    ? calls.map((call) => (call.callId === next.callId ? next : call))
    : [...calls, next];
}

/** Once the Turn has ended, no call of it is still running. */
export const stopRunningCalls = (calls: readonly ShownCall[]): readonly ShownCall[] =>
  calls.map((call) => (call.running ? { ...call, running: false } : call));
