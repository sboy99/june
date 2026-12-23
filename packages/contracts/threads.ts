import { z } from "zod";

import {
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
});
export type Message = z.infer<typeof messageSchema>;
