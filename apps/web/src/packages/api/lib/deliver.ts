import { sessionIdSchema } from "@june/contracts/ids";
import { messageSchema } from "@june/contracts/threads";
import type { ThreadStore } from "./store.ts";

/** A Run's result, delivered into the thread its Schedule was made in. */
export function deliverResult(
  store: ThreadStore,
  sessionId: string,
  runId: string,
  content: string,
  now: number,
): void {
  if (!store.has(sessionId)) return;
  const message = messageSchema.parse({
    id: `${runId}-result`,
    sessionId,
    role: "assistant",
    kind: "scheduled_result",
    content,
    partial: false,
    traceId: `${runId}-trace`,
    createdAt: new Date(now).toISOString(),
    toolCalls: [],
  });
  store.append(sessionIdSchema.parse(sessionId), message);
}
