import { z } from "zod";

import {
  callIdSchema,
  feedbackIdSchema,
  memoryIdSchema,
  messageIdSchema,
  sessionIdSchema,
  traceIdSchema,
  turnIdSchema,
} from "./ids.ts";
import { TOOL_VERDICTS } from "./tool-calls.ts";

/** `POST /sessions` (201). */
export const createSessionResponseSchema = z.object({ sessionId: sessionIdSchema });
export type CreateSessionResponse = z.infer<typeof createSessionResponseSchema>;

export const attachmentSchema = z.object({ type: z.literal("memory"), memoryId: memoryIdSchema });
export type Attachment = z.infer<typeof attachmentSchema>;

/** `POST /sessions/:id/messages`. The reply is the stream of `./stream.ts`. */
export const sendMessageRequestSchema = z.object({
  content: z.string().min(1),
  /** The api does not read these yet; it drops them. */
  attachments: z.array(attachmentSchema).optional(),
});
export type SendMessageRequest = z.infer<typeof sendMessageRequestSchema>;

/** `POST /feedback`. */
export const feedbackRequestSchema = z.object({
  sessionId: sessionIdSchema,
  turnId: turnIdSchema,
  kind: z.enum(["thumbs_up", "thumbs_down"]),
});
export type FeedbackRequest = z.infer<typeof feedbackRequestSchema>;

/** `POST /feedback` (201). */
export const feedbackResponseSchema = z.object({ id: feedbackIdSchema });
export type FeedbackResponse = z.infer<typeof feedbackResponseSchema>;

/** How many items a page holds when the query names no `limit`, and the most it ever holds. */
export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 100;

/** The title of a Session that has no user message. */
export const UNTITLED = "Untitled";
export const TITLE_MAX_CHARS = 80;

/** A Session's title: its first user message on one line, cut to `TITLE_MAX_CHARS`. */
export function titleOf(firstUserMessage: string | null): string {
  // By code point, so the cut never splits a surrogate pair.
  const chars = Array.from((firstUserMessage ?? "").replace(/\s+/g, " ").trim());
  if (chars.length === 0) return UNTITLED;
  if (chars.length <= TITLE_MAX_CHARS) return chars.join("");
  return `${chars.slice(0, TITLE_MAX_CHARS - 1).join("")}…`;
}

/** A Session as a list shows it. */
export const threadSchema = z.object({
  id: sessionIdSchema,
  title: z.string(),
  lastActivityAt: z.iso.datetime(),
  /** June is working in it. The server does not say yet. */
  live: z.boolean().optional(),
  /** Its last message is an error, as a failed job run posts. */
  failed: z.boolean().optional(),
});
export type Thread = z.infer<typeof threadSchema>;

/** `GET /sessions?cursor=&limit=`, last activity first. `nextCursor` is null on the last page. */
export const threadPageSchema = z.object({
  items: z.array(threadSchema),
  nextCursor: z.string().min(1).nullable(),
});
export type ThreadPage = z.infer<typeof threadPageSchema>;

/** A stored Tool call. `args` and `output` are redacted and capped. */
export const toolCallSchema = z.object({
  callId: callIdSchema,
  /** The `delegate_task` call whose sub-agent made this one; else null. */
  parentCallId: callIdSchema.nullable(),
  tool: z.string(),
  args: z.record(z.string(), z.unknown()),
  verdict: z.enum(TOOL_VERDICTS),
  /** Null until the call has run, or when it never ran. */
  ok: z.boolean().nullable(),
  output: z.string().nullable(),
  /** How long the call took. The server does not store it yet. */
  durationMs: z.number().int().nonnegative().optional(),
});
export type ToolCall = z.infer<typeof toolCallSchema>;

/** One thing a reply did, or what that cost. */
export const diffLineSchema = z.object({ kind: z.enum(["did", "cost"]), text: z.string() });
export type DiffLine = z.infer<typeof diffLineSchema>;

/** How grave an alert is. */
export const alertKindSchema = z.enum(["warn", "error"]);
export type AlertKind = z.infer<typeof alertKindSchema>;

/** One stored message. */
export const messageSchema = z.object({
  id: messageIdSchema,
  sessionId: sessionIdSchema,
  role: z.enum(["user", "assistant"]),
  /** `warn` and `error` come from scheduled Run alerts. */
  kind: z.enum(["chat", "scheduled_result", ...alertKindSchema.options]),
  content: z.string(),
  /** True when the reply was cut short or aborted. */
  partial: z.boolean(),
  traceId: traceIdSchema,
  createdAt: z.iso.datetime(),
  /** A Turn's calls, oldest first: on its reply, or on its user message while there is no reply. */
  toolCalls: z.array(toolCallSchema).optional(),
  /** A reply's outcome. The server does not say yet. */
  diff: z.array(diffLineSchema).optional(),
  /** Closes a reply after a quiet moment. The server does not say yet. */
  chord: z.string().optional(),
});
export type Message = z.infer<typeof messageSchema>;

/** `GET /sessions/:id/messages?cursor=&limit=`, newest first. `nextCursor` is null on the last page. */
export const messagePageSchema = z.object({
  items: z.array(messageSchema),
  nextCursor: z.string().min(1).nullable(),
});
export type MessagePage = z.infer<typeof messagePageSchema>;

/** Answer of `POST /sessions/:id/cancel`: false when the Session had no running Turn. */
export const cancelTurnResponseSchema = z.object({ cancelled: z.boolean() });
export type CancelTurnResponse = z.infer<typeof cancelTurnResponseSchema>;

/** How many of each of the infected June has counted around the route. */
export const threatSchema = z.object({
  choir: z.number().int().nonnegative(),
  weepers: z.number().int().nonnegative(),
  crowned: z.number().int().nonnegative(),
});

/** One leg of the route a thread is walking. */
export const legSchema = z.object({
  name: z.string().min(1),
  status: z.enum(["done", "current", "ahead"]),
});
export type Leg = z.infer<typeof legSchema>;

/**
 * What June knows of the world in a thread. No route serves it yet: `threat` is null and `legs`
 * empty when there is nothing to show.
 */
export const threadStateSchema = z.object({
  threat: threatSchema.nullable(),
  legs: z.array(legSchema),
});
export type ThreadState = z.infer<typeof threadStateSchema>;
