import type { messageSchema, threadSchema, toolCallSchema } from "@june/contracts/threads";
import type { Message, SessionListing, ToolCallRecord } from "@june/core";
import type { z } from "zod";

export type ThreadView = Readonly<z.input<typeof threadSchema>>;
export type MessageView = Readonly<z.input<typeof messageSchema>>;
type ToolCallView = Readonly<z.input<typeof toolCallSchema>>;

const UNTITLED = "Untitled";
const TITLE_MAX_CHARS = 80;

/** The first user message on one line, cut to `TITLE_MAX_CHARS`. */
function titleOf(firstUserMessage: string | null): string {
  // By code point, so the cut never splits a surrogate pair.
  const chars = Array.from((firstUserMessage ?? "").replace(/\s+/g, " ").trim());
  if (chars.length === 0) return UNTITLED;
  if (chars.length <= TITLE_MAX_CHARS) return chars.join("");
  return `${chars.slice(0, TITLE_MAX_CHARS - 1).join("")}…`;
}

export const toThreadView = ({
  id,
  firstUserMessage,
  lastActivityAt,
}: SessionListing): ThreadView => ({ id, title: titleOf(firstUserMessage), lastActivityAt });

/**
 * Each Turn's calls keyed by the message that shows them: the first reply sharing the user message's
 * trace id, else the user message itself. `turnMessages` is oldest first.
 */
function callsByMessage(
  turnMessages: readonly Message[],
  calls: readonly ToolCallRecord[],
): ReadonlyMap<string, readonly ToolCallView[]> {
  const callIds = new Map(calls.map((call) => [call.id, call.callId]));
  const shownOn = new Map(
    turnMessages.flatMap((message, at) => {
      if (message.role !== "user") return [];
      const reply = turnMessages
        .slice(at + 1)
        .find((later) => later.role === "assistant" && later.traceId === message.traceId);
      return [[message.id, (reply ?? message).id] as const];
    }),
  );
  const views = calls.map((call) => ({
    messageId: shownOn.get(call.messageId),
    view: {
      callId: call.callId,
      parentCallId: callIds.get(call.parentToolCallId ?? "") ?? null,
      tool: call.tool,
      args: { ...call.args },
      verdict: call.verdict,
      ok: call.ok,
      output: call.output,
    },
  }));
  return new Map(
    [...shownOn.values()].map((id) => [
      id,
      views.filter((entry) => entry.messageId === id).map((entry) => entry.view),
    ]),
  );
}

export function toMessageViews(
  page: readonly Message[],
  turnMessages: readonly Message[],
  calls: readonly ToolCallRecord[],
): readonly MessageView[] {
  const byMessage = callsByMessage(turnMessages, calls);
  return page.map(({ id, sessionId, role, kind, content, partial, traceId, createdAt }) => ({
    id,
    sessionId,
    role,
    kind,
    content,
    partial,
    traceId,
    createdAt,
    toolCalls: [...(byMessage.get(id) ?? [])],
  }));
}
