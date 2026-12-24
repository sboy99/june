import type { SessionId } from "@june/contracts/ids";
import type { StreamEvent } from "@june/contracts/stream";
import type { JuneClient } from "../../api/client.ts";
import { JuneError } from "../../api/errors.ts";
import { createFrameBatch } from "./frame-batch.ts";
import { stopRunningCalls, withCall } from "./live-calls.ts";
import type { StopSwitch } from "./stop-switch.ts";
import { isBusy, type Turn } from "./turns.ts";

const UNSENT = "Not sent. Retry when the line is back.";
const CUT_OFF = "The line dropped before she finished. Retry to ask again.";
const STOPPED = "Stopped. Nothing after this point ran.";
const ENDED_EARLY = "She was cut off before she finished. Retry to ask again.";

/** How long June has to end a stopped Turn before the page stops listening to her. */
const STOP_TIMEOUT_MS = 10_000;

type Change = (turn: Turn) => Turn;

const failed =
  (message: string, unsent = false): Change =>
  (turn) => ({
    ...turn,
    status: "failed",
    calls: stopRunningCalls(turn.calls),
    failure: { message, unsent, at: new Date().toISOString() },
  });

const stopped: Change = (turn) => ({
  ...turn,
  status: "stopped",
  calls: stopRunningCalls(turn.calls),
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
  if (event.type === "warn") {
    const warning = { message: event.message, at: new Date().toISOString() };
    return (turn) => ({ ...turn, warnings: [...turn.warnings, warning] });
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
  /** Given every event of the answer, as it comes. */
  readonly onEvent: (event: StreamEvent) => void;
  /** Called once the server has the message. */
  readonly onAccepted: () => void;
};

/** The end of a stream: the Turn is done, or stopped, unless it has already ended another way. */
const settle =
  (gaveUp: boolean): Change =>
  (turn) => {
    if (!isBusy(turn)) return turn;
    return gaveUp
      ? stopped(turn)
      : { ...turn, status: "done", calls: stopRunningCalls(turn.calls) };
  };

/** Aborts `signal` when a Turn is still running too long after a Stop. */
function createStopDeadline(stop: StopSwitch) {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  stop.onPress(() => {
    clearTimeout(timer);
    timer = setTimeout(() => abort.abort(), STOP_TIMEOUT_MS);
  });
  return { signal: abort.signal, clear: () => clearTimeout(timer) };
}

type StopDeadline = ReturnType<typeof createStopDeadline>;

/** True when June took the Stop. */
const cancelled = (client: JuneClient, threadId: SessionId) =>
  client.cancel(threadId).then(
    () => true,
    () => false,
  );

/** Passes a Stop on to June. Her cancelled `done` is what ends the Turn. */
async function passStopOn({ client, threadId, update }: RunOptions, deadline: StopDeadline) {
  if (await cancelled(client, threadId)) return;
  // The Turn goes on: its row says so, and Stop can be pressed again.
  deadline.clear();
  update((turn) => ({ ...turn, stopLostAt: new Date().toISOString() }));
}

/** Sends the Turn's message. False when it was not sent, which the Turn then shows. */
async function post(options: RunOptions, signal: AbortSignal) {
  const { client, threadId, turn, update } = options;
  const { text, attachments, id: idempotencyKey } = turn;
  try {
    await client.messages.send(
      threadId,
      { text, idempotencyKey, ...(attachments?.length ? { attachments } : {}) },
      { signal },
    );
    return true;
  } catch (error) {
    // Only a lost line leaves it open that June has the message.
    const unsent = !(error instanceof JuneError && error.kind !== "network");
    // She may have it and be running it, so a Stop pressed meanwhile still has to reach her.
    const stopTaken = unsent && turn.stop.isPressed() && (await cancelled(client, threadId));
    // Else shown on the Turn's own row, with Retry.
    update(stopTaken ? stopped : failed(UNSENT, unsent));
    return false;
  }
}

/** Writes June's answer into the Turn, at most once a frame. */
async function readReply(options: RunOptions, signal: AbortSignal) {
  const { client, threadId, turn, update, onEvent } = options;
  const batch = createFrameBatch(update);
  try {
    for await (const event of onceEach(client.stream(threadId, { signal }))) {
      onEvent(event);
      const change = changeFor(event, turn.stop.isPressed());
      if (change) batch.add(change);
    }
    batch.add(settle(signal.aborted));
  } catch {
    // Without a `meta` the page cannot tell June's copy of the message from a new one, so Retry
    // keeps the key and joins or replays the Turn it started.
    batch.add((turn) => failed(CUT_OFF, turn.traceId === undefined)(turn));
  }
  await batch.applied();
}

/** Sends a Turn's message and reads June's answer to it. */
export async function runTurn(options: RunOptions) {
  const { turn, onAccepted } = options;
  const deadline = createStopDeadline(turn.stop);
  if (await post(options, deadline.signal)) {
    onAccepted();
    // Only now, so that a Stop pressed while the message was on its way finds a Turn to cancel.
    turn.stop.onPress(() => void passStopOn(options, deadline));
    await readReply(options, deadline.signal);
  }
  deadline.clear();
}
