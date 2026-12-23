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

/** A Session as a list shows it. No route sends it yet. */
export const threadSchema = z.object({
  id: sessionIdSchema,
  title: z.string(),
  lastActivityAt: z.iso.datetime(),
});
export type Thread = z.infer<typeof threadSchema>;

/** A tool call a Turn made, in its stored form (redacted and capped). */
export const messageToolCallSchema = z.object({
  callId: callIdSchema,
  tool: z.string().min(1),
  args: z.record(z.string(), z.unknown()),
  /** Null until the call has a result. */
  ok: z.boolean().nullable(),
  output: z.string().nullable(),
});
export type MessageToolCall = z.infer<typeof messageToolCallSchema>;

/** One stored message. No route sends it yet. */
export const messageSchema = z.object({
  id: messageIdSchema,
  sessionId: sessionIdSchema,
  role: z.enum(["user", "assistant"]),
  kind: z.enum(["chat", "scheduled_result"]),
  content: z.string(),
  /** True when the reply was cut short or aborted. */
  partial: z.boolean(),
  traceId: traceIdSchema,
  createdAt: z.iso.datetime(),
  /** The calls of the Turn: on its reply, or on the user message when there is none. */
  toolCalls: z.array(messageToolCallSchema).optional(),
});
export type Message = z.infer<typeof messageSchema>;

/** The query of a paged list. `cursor` is the `nextCursor` of the page before. */
export const pageQuerySchema = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type PageQuery = z.infer<typeof pageQuerySchema>;

/** `GET /sessions`, last activity first. `nextCursor` is null on the last page. */
export const threadPageSchema = z.object({
  items: z.array(threadSchema),
  nextCursor: z.string().min(1).nullable(),
});
export type ThreadPage = z.infer<typeof threadPageSchema>;

/** `GET /sessions/:id/messages`, newest first. */
export const messagePageSchema = z.object({
  items: z.array(messageSchema),
  nextCursor: z.string().min(1).nullable(),
});
export type MessagePage = z.infer<typeof messagePageSchema>;
