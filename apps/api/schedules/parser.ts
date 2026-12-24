import {
  type ScheduleCreateRequest,
  scheduleCreateRequestSchema,
  type ScheduleUpdateRequest,
  scheduleUpdateRequestSchema,
} from "@june/contracts/schedules";

export type Parsed<T> =
  { readonly ok: true; readonly request: T } | { readonly ok: false; readonly error: string };

/** Validates the body of `POST /schedules`; no HTTP concerns. */
export function parseCreateBody(body: unknown): Parsed<ScheduleCreateRequest> {
  const parsed = scheduleCreateRequestSchema.safeParse(body);
  if (!parsed.success) return { ok: false, error: "cron and prompt are required" };
  return { ok: true, request: parsed.data };
}

/** Validates the body of `PATCH /schedules/:id`: at least one known field. */
export function parseUpdateBody(body: unknown): Parsed<ScheduleUpdateRequest> {
  const parsed = scheduleUpdateRequestSchema.safeParse(body);
  if (!parsed.success || Object.keys(parsed.data).length === 0) {
    return { ok: false, error: "name a field to change; status is active or paused" };
  }
  return { ok: true, request: parsed.data };
}
