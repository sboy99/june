import type { SessionId } from "@june/contracts/ids";
import type { StreamEvent } from "@june/contracts/stream";
import type { JuneClient } from "../../api/client.ts";
import { createFrameBatch } from "./frame-batch.ts";
import type { Turn } from "./turns.ts";

const UNSENT = "Not sent. Retry when the line is back.";
const CUT_OFF = "The line dropped before she finished. Retry to ask again.";

type Change = (turn: Turn) => Turn;

const failed =
  (message: string, unsent = false): Change =>
  (turn) => ({
    ...turn,
    status: "failed",
    failure: { message, unsent, at: new Date().toISOString() },
  });

/** What an event adds to its Turn. Tool calls show once the stored log is read again. */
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
  try {
    for await (const event of client.stream(threadId)) {
      const change = changeFor(event);
      if (change) batch.add(change);
    }
    batch.add((last) => (last.status === "failed" ? last : { ...last, status: "done" }));
  } catch {
    batch.add(failed(CUT_OFF));
  }
  await batch.applied();
}
