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

/** A change that leaves whatever else its Turn holds as it was. */
type Change = <T extends TurnState>(turn: T) => T;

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

/** What an event changes in its Turn, when it changes anything. */
export function changeFor(event: StreamEvent, context: EventContext): Change | undefined {
  const { at, stopPressed } = context;
  if (event.type === "meta") {
    return (turn) => ({ ...turn, status: "streaming", traceId: event.traceId });
  }
  if (event.type === "delta") {
    return (turn) => ({
      ...turn,
      reply: turn.reply + event.text,
      repliedAt: turn.repliedAt ?? at,
    });
  }
  if (
    event.type === "tool_call" ||
    event.type === "tool_result" ||
    event.type === "approval_required"
  ) {
    return (turn) => ({ ...turn, calls: withCall(turn.calls, event, at) });
  }
  if (event.type === "warn") {
    const warning = { message: event.message, at };
    return (turn) => ({ ...turn, warnings: [...turn.warnings, warning] });
  }
  const failure = (message: string) => ({ message, at, unsent: false });
  if (event.type === "error") return (turn) => failed(turn, failure(event.message));
  // A `done` is partial when the Turn was cancelled, or a replayed one had been cut short.
  if (event.type !== "done" || !event.partial) return undefined;
  // June also cancels on her own, as when she shuts down, and that is not the user's Stop.
  return stopPressed ? (turn) => stopped(turn, at) : (turn) => failed(turn, failure(ENDED_EARLY));
}

/** The Turn with this event in it: the same one when the event changes nothing. */
export const applyEvent = <T extends TurnState>(
  turn: T,
  event: StreamEvent,
  context: EventContext,
): T => changeFor(event, context)?.(turn) ?? turn;
