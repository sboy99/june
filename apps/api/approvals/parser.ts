import { approvalRequestSchema } from "@june/contracts/approvals";
import type { ApprovalDecision } from "@june/core";

export type ParsedAnswer =
  | { readonly ok: true; readonly decision: ApprovalDecision; readonly sessionId: string }
  | { readonly ok: false; readonly error: string };

/** Validates the body of `POST /approvals/:id`; no HTTP concerns. */
export function parseAnswer(body: unknown): ParsedAnswer {
  const parsed = approvalRequestSchema.safeParse(body);
  if (!parsed.success)
    return { ok: false, error: 'decision must be "approve" or "deny", and sessionId is required' };
  const decision = parsed.data.decision === "approve" ? "approved" : "denied";
  return { ok: true, decision, sessionId: parsed.data.sessionId };
}
