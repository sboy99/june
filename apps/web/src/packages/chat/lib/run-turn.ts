import type { SessionId } from "@june/contracts/ids";
import type { StreamEvent } from "@june/contracts/stream";
import type { JuneClient } from "../../api/client.ts";
import { JuneError } from "../../api/errors.ts";
import { createFrameBatch } from "./frame-batch.ts";
import { ended, withCall } from "./live-calls.ts";
import { isBusy, type Turn } from "./turns.ts";

const UNSENT = "Not sent. Retry when the line is back.";
const CUT_OFF = "The line dropped before she finished. Retry to ask again.";
const STOPPED = "Stopped. Nothing after this point ran.";
const ENDED_EARLY = "She was cut off before she finished. Retry to ask again.";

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

/** The events, each once: one whose id has been seen is a repeat. */
async function* onceEach(events: AsyncIterable<StreamEvent>) {
  let seen = 0;
  for await (const event of events) {
    if (event.id !== undefined && event.id <= seen) continue;
    seen = event.id ?? seen;
    yield event;
  }
}

/** What an event adds to its Turn. */
function changeFor(event: StreamEvent, stopPressed: boolean): Change | undefined {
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
  // A `done` is partial when the Turn was cancelled, or a replayed one had been cut short.
  if (event.type !== "done" || !event.partial) return undefined;
  // June also cancels on her own, as when she shuts down, and that is not the user's Stop.
  return stopPressed ? stopped : failed(ENDED_EARLY);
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
  } catch (error) {
    // Shown on the Turn's own row, with Retry. Only a lost line leaves it open that June has it.
    const answered = error instanceof JuneError && error.kind !== "network";
    update(failed(UNSENT, !answered));
    return;
  }
  onAccepted();
  // Only now, so that a Stop pressed while the message was on its way finds a Turn to cancel.
  turn.stop.onPress(() => void cancelTurn(options));
  try {
    for await (const event of onceEach(client.stream(threadId))) {
      const change = changeFor(event, turn.stop.isPressed());
      if (change) batch.add(change);
    }
    batch.add(settle);
  } catch {
    // Without a `meta` the page cannot tell June's copy of the message from a new one, so Retry
    // keeps the key and joins or replays the Turn it started.
    batch.add((turn) => failed(CUT_OFF, turn.traceId === undefined)(turn));
  }
  await batch.applied();
}
