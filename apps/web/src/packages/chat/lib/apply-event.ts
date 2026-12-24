/** What the stream's events make of a Turn. Plain data in and out: the time is passed in. */
import type { StreamEvent } from "@june/contracts/stream";
import { stopRunningCalls, withCall } from "./live-calls.ts";
import type { Failure, TurnState } from "./turns.ts";

const STOPPED = "Stopped. Nothing after this point ran.";
const ENDED_EARLY = "She was cut off before she finished. Retry to ask again.";

export type EventContext = {
  /** When the event was heard. */
  readonly at: string;
  /** The user has pressed Stop on this Turn. */
  readonly stopPressed: boolean;
};

/** The Turn ended short. */
export const failed = <T extends TurnState>(turn: T, failure: Failure): T => ({
  ...turn,
  status: "failed",
  calls: stopRunningCalls(turn.calls),
  failure,
});

/** The user ended the Turn. */
export const stopped = <T extends TurnState>(turn: T, at: string): T => ({
  ...turn,
  status: "stopped",
  calls: stopRunningCalls(turn.calls),
  failure: { message: STOPPED, at, unsent: false },
});

/** False for an event that leaves every Turn as it is. */
export const changesTurn = (event: StreamEvent) =>
  !(
    event.type === "thinking" ||
    event.type === "trace_step" ||
    (event.type === "done" && !event.partial)
  );

/** The Turn with this event in it: the same one when the event changes nothing. */
export function applyEvent<T extends TurnState>(
  turn: T,
  event: StreamEvent,
  context: EventContext,
): T {
  if (!changesTurn(event)) return turn;
  const { at, stopPressed } = context;
  if (event.type === "meta") return { ...turn, status: "streaming", traceId: event.traceId };
  if (event.type === "delta") {
    return { ...turn, reply: turn.reply + event.text, repliedAt: turn.repliedAt ?? at };
  }
  if (
    event.type === "tool_call" ||
    event.type === "tool_result" ||
    event.type === "approval_required"
  ) {
    return { ...turn, calls: withCall(turn.calls, event, at) };
  }
  if (event.type === "warn") {
    return { ...turn, warnings: [...turn.warnings, { message: event.message, at }] };
  }
  const failure = (message: string) => ({ message, at, unsent: false });
  if (event.type === "error") return failed(turn, failure(event.message));
  // What is left is a partial `done`: the Turn was cancelled, or a replayed one had been cut short.
  // June also cancels on her own, as when she shuts down, and that is not the user's Stop.
  return stopPressed ? stopped(turn, at) : failed(turn, failure(ENDED_EARLY));
}
