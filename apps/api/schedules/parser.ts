import { z } from "zod";
import type { ScheduleStatus } from "@june/core";

const bodySchema = z.object({ status: z.enum(["active", "paused"]) });

export type ParsedPatch =
  | { readonly ok: true; readonly status: ScheduleStatus }
  | { readonly ok: false; readonly error: string };

/** Validates the body of `PATCH /schedules/:id`; no HTTP concerns. */
export function parsePatchBody(body: unknown): ParsedPatch {
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return { ok: false, error: 'status must be "active" or "paused"' };
  return { ok: true, status: parsed.data.status };
}
