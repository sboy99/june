import { z } from "zod";

import { approvalIdSchema, callIdSchema, sessionIdSchema } from "./ids.ts";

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

/**
 * What the ask is about, as the question to put: verb, target and scope ("Delete depot-cache/* (3
 * routes)?"). Absent for a call that cannot be put so; the tool and arguments say it then.
 */
export const askWordsShape = {
  verb: z.string().min(1).optional(),
  target: z.string().min(1).optional(),
  scope: z.string().min(1).optional(),
};

/** An ask, open or answered. An ask that timed out reads as `denied`. */
export const approvalSchema = z.object({
  id: approvalIdSchema,
  sessionId: sessionIdSchema,
  callId: callIdSchema,
  tool: z.string().min(1),
  /** Stored form: redacted and capped. */
  args: z.record(z.string(), z.unknown()),
  ...askWordsShape,
  status: z.enum(["pending", "approved", "denied"]),
  createdAt: z.iso.datetime(),
});
export type Approval = z.infer<typeof approvalSchema>;

/**
 * `GET /approvals?sessionId=&status=`, oldest first. It holds the newest 100 that match, at most.
 */
export const approvalListSchema = z.array(approvalSchema);

/** The query of `GET /approvals`. */
export const approvalListQuerySchema = z.object({
  sessionId: sessionIdSchema.optional(),
  status: approvalSchema.shape.status.optional(),
});
export type ApprovalListQuery = z.infer<typeof approvalListQuerySchema>;
