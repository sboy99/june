import type { SessionId } from "@june/contracts/ids";
import type { StreamEvent } from "@june/contracts/stream";
import type { JuneClient } from "../../api/client.ts";
import { createFrameBatch } from "./frame-batch.ts";
import { ended, withCall } from "./live-calls.ts";
import { isBusy, type Turn } from "./turns.ts";

const UNSENT = "Not sent. Retry when the line is back.";
const CUT_OFF = "The line dropped before she finished. Retry to ask again.";
const STOPPED = "Stopped. Nothing after this point ran.";

type Change = (turn: Turn) => Turn;

const failed =
  (message: string, unsent = false): Change =>
  (turn) => ({
    ...turn,
    status: "failed",
    calls: ended(turn.calls),
    failure: { message, unsent, at: new Date().toISOString() },
  });

const stopped: Change = (turn) => ({
  ...turn,
  status: "stopped",
  calls: ended(turn.calls),
  failure: { message: STOPPED, unsent: false, at: new Date().toISOString() },
});

const isCancelled = (event: StreamEvent) =>
  event.type === "done" && "stopReason" in event && event.stopReason === "cancelled";

/** What an event adds to its Turn. */
function changeFor(event: StreamEvent): Change | undefined {
  if (event.type === "meta") {
    return (turn) => ({ ...turn, status: "streaming", traceId: event.traceId });
  }
  if (event.type === "delta") {
    const at = new Date().toISOString();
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
    return (turn) => ({ ...turn, calls: withCall(turn.calls, event) });
  }
  if (event.type === "error") return failed(event.message);
  return isCancelled(event) ? stopped : undefined;
}

type RunOptions = {
  readonly client: JuneClient;
  readonly threadId: SessionId;
  readonly turn: Turn;
  /** Applies a change to the Turn on screen. */
  readonly update: (change: Change) => void;
  /** Called once the server has the message. */
  readonly onAccepted: () => void;
};

/** The end of a stream: the Turn is done, unless it has already ended another way. */
const settle: Change = (turn) =>
  isBusy(turn) ? { ...turn, status: "done", calls: ended(turn.calls) } : turn;

/** Passes a Stop on to June. Her cancelled `done` is what ends the Turn. */
async function cancelTurn({ client, threadId, update }: RunOptions) {
  try {
    await client.cancel(threadId);
  } catch {
    // The Turn goes on: its row says so, and Stop can be pressed again.
    update((turn) => ({ ...turn, stopLostAt: new Date().toISOString() }));
  }
}

/** Sends a Turn's message and writes June's answer into it, at most once a frame. */
export async function runTurn(options: RunOptions) {
  const { client, threadId, turn, update, onAccepted } = options;
  const batch = createFrameBatch(update);
  try {
    const { text, attachments, id: idempotencyKey } = turn;
    await client.messages.send(threadId, {
      text,
      idempotencyKey,
      ...(attachments?.length ? { attachments } : {}),
    });
  } catch {
    // Shown on the Turn's own row, with Retry.
    update(failed(UNSENT, true));
    return;
  }
  onAccepted();
  // Only now, so that a Stop pressed while the message was on its way finds a Turn to cancel.
  turn.stop.onPress(() => void cancelTurn(options));
  try {
    for await (const event of client.stream(threadId)) {
      const change = changeFor(event);
      if (change) batch.add(change);
    }
    batch.add(settle);
  } catch {
    batch.add(failed(CUT_OFF));
  }
  await batch.applied();
}
