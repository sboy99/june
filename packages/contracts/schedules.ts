import { z } from "zod";

import { runIdSchema, scheduleIdSchema, sessionIdSchema } from "./ids.ts";

const scheduleStatusSchema = z.enum(["active", "paused"]);

/** One Schedule as `GET /schedules` sends it. `nextRunAt` is computed by the server. */
export const scheduleSchema = z.object({
  id: scheduleIdSchema,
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

/** `PATCH /schedules/:id`; the response is the Schedule. */
export const schedulePatchRequestSchema = z.object({ status: scheduleStatusSchema });
export type SchedulePatchRequest = z.infer<typeof schedulePatchRequestSchema>;

/** Makes a Schedule. No route takes it yet: the server's Schedules come from the `cronjob` tool. */
export const scheduleCreateRequestSchema = z.object({
  cron: z.string().min(1),
  /** UTC when absent. */
  timezone: z.string().min(1).optional(),
  prompt: z.string().min(1),
});
export type ScheduleCreateRequest = z.infer<typeof scheduleCreateRequestSchema>;

/** Changes the fields named. No route takes it yet; `PATCH /schedules/:id` takes only `status`. */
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
  status: z.enum(["running", "succeeded", "failed"]),
  error: z.string().nullable(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});
export type Run = z.infer<typeof runSchema>;

/** `GET /runs?scheduleId=`, newest first. */
export const runListSchema = z.array(runSchema);
