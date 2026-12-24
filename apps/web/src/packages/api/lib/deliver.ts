import { sessionIdSchema } from "@june/contracts/ids";
import { type Message, messageSchema } from "@june/contracts/threads";
import type { ThreadStore } from "./store.ts";

/** What a Run has to say, posted in its Schedule's thread. */
export function deliverResult(
  store: ThreadStore,
  sessionId: string,
  runId: string,
  { kind, content }: Pick<Message, "kind" | "content">,
  now: number,
): void {
  if (!store.has(sessionId)) return;
  const message = messageSchema.parse({
    id: `${runId}-result`,
    sessionId,
    role: "assistant",
    kind,
    content,
    partial: false,
    traceId: `${runId}-trace`,
    createdAt: new Date(now).toISOString(),
    toolCalls: [],
  });
  store.append(sessionIdSchema.parse(sessionId), message);
}
