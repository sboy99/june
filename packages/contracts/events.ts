import { z } from "zod";

import { approvalSchema } from "./approvals.ts";
import {
  approvalIdSchema,
  messageIdSchema,
  runIdSchema,
  scheduleIdSchema,
  sessionIdSchema,
} from "./ids.ts";
import { runSchema } from "./schedules.ts";
import { alertKindSchema } from "./threads.ts";

/**
 * The events of `GET /events`, a Server-Sent Events stream: each frame's `event` is the `type` and
 * its `data` the whole object. They only say what changed, and the client reads it again over REST.
 * There is no replay, so a client refetches all of it on every `ready` (ADR-0015).
 */

/** The first frame of each connection. */
export const readyEventSchema = z.object({ type: z.literal("ready") });

/** An ask was opened or answered. */
export const approvalChangedEventSchema = z.object({
  type: z.literal("approval_changed"),
  approvalId: approvalIdSchema,
  sessionId: sessionIdSchema,
  status: approvalSchema.shape.status,
});

/** A Memory was added, changed or removed. */
export const memoryChangedEventSchema = z.object({ type: z.literal("memory_changed") });

/** A Schedule was created, changed or deleted, or its next run moved on. */
export const scheduleChangedEventSchema = z.object({ type: z.literal("schedule_changed") });

/** A Run started or ended. */
export const jobChangedEventSchema = z.object({
  type: z.literal("job_changed"),
  scheduleId: scheduleIdSchema,
  runId: runIdSchema,
  sessionId: sessionIdSchema,
  status: runSchema.shape.status,
});

/**
 * What a thread's log holds has changed: a message or the result of a Tool call was stored. A `warn`
 * or `error` message is told by `warn` instead.
 */
export const messageChangedEventSchema = z.object({
  type: z.literal("message_changed"),
  sessionId: sessionIdSchema,
});

/** A `warn` or `error` message was stored in a thread. */
export const warnEventSchema = z.object({
  type: z.literal("warn"),
  sessionId: sessionIdSchema,
  messageId: messageIdSchema,
  kind: alertKindSchema,
});

export const liveEventSchema = z.discriminatedUnion("type", [
  readyEventSchema,
  approvalChangedEventSchema,
  memoryChangedEventSchema,
  scheduleChangedEventSchema,
  jobChangedEventSchema,
  messageChangedEventSchema,
  warnEventSchema,
]);
export type LiveEvent = z.infer<typeof liveEventSchema>;
