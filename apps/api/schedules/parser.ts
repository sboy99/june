import {
  type ScheduleCreateRequest,
  scheduleCreateRequestSchema,
  type ScheduleUpdateRequest,
  scheduleUpdateRequestSchema,
} from "@june/contracts/schedules";
import type { z } from "zod";

export type Parsed<T> =
  { readonly ok: true; readonly request: T } | { readonly ok: false; readonly error: string };

/** What is wrong with a body the schema refused, field by field. */
function problemsOf(body: unknown, { issues }: z.ZodError): string {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return "send a JSON object";
  const fields = body as Readonly<Record<string, unknown>>;
  return issues
    .map(({ path, message }) => {
      const field = String(path[0]);
      return fields[field] === undefined ? `${field} is required` : `${field}: ${message}`;
    })
    .join("; ");
}

/** Validates the body of `POST /schedules`; no HTTP concerns. */
export function parseCreateBody(body: unknown): Parsed<ScheduleCreateRequest> {
  const parsed = scheduleCreateRequestSchema.safeParse(body);
  if (!parsed.success) return { ok: false, error: problemsOf(body, parsed.error) };
  return { ok: true, request: parsed.data };
}

/** Validates the body of `PATCH /schedules/:id`: at least one known field. */
export function parseUpdateBody(body: unknown): Parsed<ScheduleUpdateRequest> {
  const parsed = scheduleUpdateRequestSchema.safeParse(body);
  if (!parsed.success) return { ok: false, error: problemsOf(body, parsed.error) };
  if (Object.keys(parsed.data).length === 0) return { ok: false, error: "name a field to change" };
  return { ok: true, request: parsed.data };
}
