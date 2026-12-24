import type { ApprovalRequest } from "@june/contracts/approvals";
import type { ApprovalId } from "@june/contracts/ids";
import type { StreamEvent } from "@june/contracts/stream";
import type { ToolCall } from "@june/contracts/threads";

/** The user's answer to an ask. */
export type Decision = ApprovalRequest["decision"];

/** A call as a row shows it: a stored one, or one that has no result yet. */
export type ShownCall = ToolCall & {
  readonly running?: boolean;
  /** On an ask: what it is about, when June put it in words. */
  readonly verb?: string | undefined;
  readonly target?: string | undefined;
  readonly scope?: string | undefined;
  /** On a live ask: what an answer names. */
  readonly approvalId?: ApprovalId;
  /** How the ask was answered, which may be known before the call has its outcome. */
  readonly answer?: Decision | undefined;
  /** When a scheduled run asked for this call: there was no one to ask, so it is denied. */
  readonly unattendedAt?: string;
};

type CallEvent = Extract<StreamEvent, { type: "tool_call" | "approval_required" | "tool_result" }>;

/** The words June put an ask in, from the event or the listing that carries them. */
export const wordsOf = ({ verb, target, scope }: Pick<ShownCall, "verb" | "target" | "scope">) => ({
  verb,
  target,
  scope,
});

function started(event: Exclude<CallEvent, { type: "tool_result" }>, at: string): ShownCall {
  const { callId, tool, args } = event;
  const call = { callId, parentCallId: null, tool, args, ok: null, output: null, running: true };
  if (event.type === "tool_call") return { ...call, verdict: "allow" };
  const asked = { ...call, ...wordsOf(event) };
  if (event.principal === "scheduler") {
    return { ...asked, verdict: "deny", unattendedAt: at };
  }
  return { ...asked, verdict: "ask", approvalId: event.approvalId };
}

/** The Turn's calls with this event, heard `at`, in them. */
export function withCall(
  calls: readonly ShownCall[],
  event: CallEvent,
  at: string,
): readonly ShownCall[] {
  if (event.type === "tool_result") {
    const { callId, ok, output } = event;
    return calls.map((call) =>
      call.callId === callId ? { ...call, ok, output, running: false } : call,
    );
  }
  const next = started(event, at);
  const known = calls.some((call) => call.callId === next.callId);
  return known
    ? calls.map((call) => (call.callId === next.callId ? next : call))
    : [...calls, next];
}

/** Once the Turn has ended, no call of it is still running. */
export const stopRunningCalls = (calls: readonly ShownCall[]): readonly ShownCall[] =>
  calls.map((call) => (call.running ? { ...call, running: false } : call));
