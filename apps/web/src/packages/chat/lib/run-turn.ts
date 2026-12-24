import type { SessionId } from "@june/contracts/ids";
import type { StreamEvent } from "@june/contracts/stream";
import type { JuneClient } from "../../api/client.ts";
import { JuneError } from "../../api/errors.ts";
import { applyEvent, changesTurn, failed, stopped } from "./apply-event.ts";
import { createFrameBatch } from "./frame-batch.ts";
import { stopRunningCalls } from "./live-calls.ts";
import type { StopSwitch } from "./stop-switch.ts";
import { isBusy, type Turn } from "./turns.ts";

const UNSENT = "Not sent. Retry when the line is back.";
const CUT_OFF = "The line dropped before she finished. Retry to ask again.";

/** How long June has to end a stopped Turn before the page stops listening to her. */
const STOP_TIMEOUT_MS = 10_000;

type TurnChange = (turn: Turn) => Turn;

const now = () => new Date().toISOString();

/** The events, each once: one whose id has been seen is a repeat. */
async function* onceEach(events: AsyncIterable<StreamEvent>) {
  let seen = 0;
  for await (const event of events) {
    if (event.id !== undefined && event.id <= seen) continue;
    seen = event.id ?? seen;
    yield event;
  }
}

type RunOptions = {
  readonly client: JuneClient;
  readonly threadId: SessionId;
  readonly turn: Turn;
  /** Applies a change to the Turn on screen. */
  readonly update: (change: TurnChange) => void;
  /** Given every event of the answer, as it comes. */
  readonly onEvent: (event: StreamEvent) => void;
  /** Called once the server has the message. */
  readonly onAccepted: () => void;
};

/** The end of a stream: the Turn is done, or stopped, unless it has already ended another way. */
const settle =
  (gaveUp: boolean): TurnChange =>
  (turn) => {
    if (!isBusy(turn)) return turn;
    return gaveUp
      ? stopped(turn, now())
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
  update((turn) => ({ ...turn, stopLostAt: now() }));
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
    update((latest) =>
      stopTaken ? stopped(latest, now()) : failed(latest, { message: UNSENT, at: now(), unsent }),
    );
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
      // Nothing to wait a frame for, as on each `trace_step`.
      if (!changesTurn(event)) continue;
      // Read as the event is heard, not when its frame comes.
      const context = { at: now(), stopPressed: turn.stop.isPressed() };
      batch.add((latest) => applyEvent(latest, event, context));
    }
    batch.add(settle(signal.aborted));
  } catch {
    // Without a `meta` the page cannot tell June's copy of the message from a new one, so Retry
    // keeps the key and joins or replays the Turn it started.
    batch.add((latest) =>
      failed(latest, { message: CUT_OFF, at: now(), unsent: latest.traceId === undefined }),
    );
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
