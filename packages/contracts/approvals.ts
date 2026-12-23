import { z } from "zod";

import { approvalIdSchema, sessionIdSchema } from "./ids.ts";

/** `POST /approvals/:id`. The Approval must belong to the Session named. */
export const approvalRequestSchema = z.object({
  decision: z.enum(["approve", "deny"]),
  sessionId: sessionIdSchema,
});
export type ApprovalRequest = z.infer<typeof approvalRequestSchema>;

/** `POST /approvals/:id` (200): the request's verb comes back in the past tense. */
export const approvalResponseSchema = z.object({
  approvalId: approvalIdSchema,
  decision: z.enum(["approved", "denied"]),
});
export type ApprovalResponse = z.infer<typeof approvalResponseSchema>;
