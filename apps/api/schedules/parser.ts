import { schedulePatchRequestSchema } from "@june/contracts/schedules";
import type { ScheduleStatus } from "@june/core";

export type ParsedPatch =
  | { readonly ok: true; readonly status: ScheduleStatus }
  | { readonly ok: false; readonly error: string };

/** Validates the body of `PATCH /schedules/:id`; no HTTP concerns. */
export function parsePatchBody(body: unknown): ParsedPatch {
  const parsed = schedulePatchRequestSchema.safeParse(body);
  if (!parsed.success) return { ok: false, error: 'status must be "active" or "paused"' };
  return { ok: true, status: parsed.data.status };
}
