import { z } from "zod";
import type { ApprovalDecision } from "@june/core";

const answerSchema = z.object({
  decision: z.enum(["approve", "deny"]),
  /** Optional guard: when given, the Approval must belong to this Session. */
  sessionId: z.string().min(1).optional(),
});

export type ParsedAnswer =
  | { readonly ok: true; readonly decision: ApprovalDecision; readonly sessionId: string | undefined }
  | { readonly ok: false; readonly error: string };

/** Validates the body of `POST /approvals/:id`; no HTTP concerns. */
export function parseAnswer(body: unknown): ParsedAnswer {
  const parsed = answerSchema.safeParse(body);
  if (!parsed.success) return { ok: false, error: 'decision must be "approve" or "deny"' };
  const decision = parsed.data.decision === "approve" ? "approved" : "denied";
  return { ok: true, decision, sessionId: parsed.data.sessionId };
}
