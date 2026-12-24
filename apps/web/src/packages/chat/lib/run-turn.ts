import type { SessionId } from "@june/contracts/ids";
import type { StreamEvent } from "@june/contracts/stream";
import type { JuneClient } from "../../api/client.ts";
import { createFrameBatch } from "./frame-batch.ts";
import { ended, withCall } from "./live-calls.ts";
import type { Turn } from "./turns.ts";

const UNSENT = "Not sent. Retry when the line is back.";
const CUT_OFF = "The line dropped before she finished. Retry to ask again.";

type Change = (turn: Turn) => Turn;

const failed =
  (message: string, unsent = false): Change =>
  (turn) => ({
    ...turn,
    status: "failed",
    calls: ended(turn.calls),
    failure: { message, unsent, at: new Date().toISOString() },
  });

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
  return event.type === "error" ? failed(event.message) : undefined;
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

/** Sends a Turn's message and writes June's answer into it, at most once a frame. */
export async function runTurn({ client, threadId, turn, update, onAccepted }: RunOptions) {
  const batch = createFrameBatch(update);
  try {
    await client.messages.send(threadId, { text: turn.text, idempotencyKey: turn.id });
  } catch {
    // Shown on the Turn's own row, with Retry.
    update(failed(UNSENT, true));
    return;
  }
  onAccepted();
  try {
    for await (const event of client.stream(threadId)) {
      const change = changeFor(event);
      if (change) batch.add(change);
    }
    batch.add((last) =>
      last.status === "failed" ? last : { ...last, status: "done", calls: ended(last.calls) },
    );
  } catch {
    batch.add(failed(CUT_OFF));
  }
  await batch.applied();
}
