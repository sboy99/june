import type { SessionManager } from "@june/session";

import type { TurnEvent } from "./turns/index.ts";

/**
 * The stored result of a finished Turn, as the SSE events a first request would have sent:
 * its ids, then the whole reply as one delta. Nothing runs.
 */
export async function* replayTurn(
  sessions: SessionManager,
  userId: string,
  sessionId: string,
  turnId: string,
): AsyncGenerator<
  | TurnEvent
  | {
      readonly event: "done";
      readonly data: { readonly replayed: true; readonly partial: boolean };
    }
> {
  const history = await sessions.history(userId, sessionId);
  const at = history.findIndex((message) => message.id === turnId);
  const asked = history[at];
  if (!asked) return;
  yield { event: "meta", data: { sessionId, turnId, traceId: asked.traceId } };
  const reply = history[at + 1];
  if (reply?.role !== "assistant") return;
  if (reply.content) yield { event: "delta", data: { text: reply.content } };
  yield { event: "done", data: { replayed: true, partial: reply.partial } };
}
