import { z } from "zod";

import { runIdSchema, scheduleIdSchema, sessionIdSchema } from "./ids.ts";

/** The limits every Schedule write obeys: the `cronjob` tool, the HTTP API and the web's fake. */
export const MAX_ACTIVE_SCHEDULES = 20;
export const MIN_INTERVAL_MINUTES = 15;

/** Why a write is refused, in words for the user. */
export const SCHEDULE_LIMIT_MESSAGE = `Schedule limit reached: ${MAX_ACTIVE_SCHEDULES} active Schedules. Delete or pause one first.`;
export const SCHEDULE_TOO_FREQUENT_MESSAGE = `Too frequent: Schedules must be at least ${MIN_INTERVAL_MINUTES} minutes apart.`;
export const SCHEDULE_PRIVATE_MESSAGE = "Schedules can't carry secrets or personal details.";

const NAME_WORDS = 3;

/** The name of a Schedule nobody named: the first words of its prompt. */
export const scheduleName = (prompt: string): string =>
  prompt
    .trim()
    .replace(/[.!?]+$/, "")
    .split(/\s+/)
    .slice(0, NAME_WORDS)
    .join(" ")
    .replace(/^\w/, (first) => first.toUpperCase());

const scheduleStatusSchema = z.enum(["active", "paused"]);

/** One Schedule as `GET /schedules` sends it. `nextRunAt` is computed by the server. */
export const scheduleSchema = z.object({
  id: scheduleIdSchema,
  /** Short label; derived from the prompt when none was given. */
  name: z.string(),
  /** The thread results are delivered into; null when there is none. */
  sessionId: sessionIdSchema.nullable(),
  cron: z.string().min(1),
  /** IANA timezone the cron expression is read in. */
  timezone: z.string().min(1),
  prompt: z.string(),
  status: scheduleStatusSchema,
  nextRunAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
});
export type Schedule = z.infer<typeof scheduleSchema>;

/** `GET /schedules`, oldest first. */
export const scheduleListSchema = z.array(scheduleSchema);

/** `POST /schedules`; the response is the Schedule. */
export const scheduleCreateRequestSchema = z.object({
  /** Derived from the prompt when absent. */
  name: z.string().trim().min(1).optional(),
  /** The thread to deliver into; the server opens a new one when absent. */
  sessionId: sessionIdSchema.optional(),
  cron: z.string().min(1),
  /** UTC when absent. */
  timezone: z.string().min(1).optional(),
  prompt: z.string().min(1),
});
export type ScheduleCreateRequest = z.infer<typeof scheduleCreateRequestSchema>;

/** `PATCH /schedules/:id` changes the fields named; the response is the Schedule. */
export const scheduleUpdateRequestSchema = scheduleCreateRequestSchema
  .partial()
  .extend({ status: scheduleStatusSchema.optional() });
export type ScheduleUpdateRequest = z.infer<typeof scheduleUpdateRequestSchema>;

/** One firing of a Schedule (a job run in the web app's words). */
export const runSchema = z.object({
  id: runIdSchema,
  scheduleId: scheduleIdSchema,
  sessionId: sessionIdSchema,
  fireTime: z.iso.datetime(),
  /** `denied`: the Run did its work, but at least one Tool call was refused. */
  status: z.enum(["running", "succeeded", "failed", "denied"]),
  /** One line for the user, set when the Run is `failed` or `denied`. */
  error: z.string().nullable(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});
export type Run = z.infer<typeof runSchema>;

/** The query of `GET /runs`: every Run of the user when nothing is named. */
export const runListQuerySchema = z.object({
  scheduleId: z.string().min(1).optional(),
  status: runSchema.shape.status.optional(),
  limit: z.coerce.number().int().positive().optional(),
});
export type RunListQuery = z.infer<typeof runListQuerySchema>;

/** `GET /runs?scheduleId=&status=&limit=`, newest first. */
export const runListSchema = z.array(runSchema);
