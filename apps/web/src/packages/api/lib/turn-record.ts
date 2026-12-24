/** What a fake Turn leaves in its thread. */
import type { SessionId } from "@june/contracts/ids";
import { type Message, messageSchema, type ToolCall } from "@june/contracts/threads";
import { replyText } from "./script.ts";
import type { ThreadStore } from "./store.ts";
import type { Outcome } from "./turn.ts";

type Fields = Pick<Message, "role" | "content" | "partial"> & { toolCalls?: ToolCall[] };

export function turnMessage(
  { sessionId, turnId, now }: { sessionId: SessionId; turnId: string; now: number },
  fields: Fields,
): Message {
  return messageSchema.parse({
    id: fields.role === "user" ? turnId : `${turnId}-reply`,
    sessionId,
    kind: "chat",
    traceId: `${turnId}-trace`,
    createdAt: new Date(now).toISOString(),
    toolCalls: [],
    ...fields,
  });
}

/** Stores what the Turn produced: on its reply, or on the user message when there is none. */
export function storeOutcome(
  store: ThreadStore,
  ids: { sessionId: SessionId; turnId: string; now: number },
  { events, partial }: Outcome,
  calls: readonly ToolCall[],
): void {
  const content = replyText(events);
  const toolCalls = [...calls];
  if (content) {
    const fields = { role: "assistant", content, partial, toolCalls } as const;
    store.append(ids.sessionId, turnMessage(ids, fields));
  } else if (toolCalls.length > 0) {
    store.setToolCalls(ids.sessionId, ids.turnId, toolCalls);
  }
}
