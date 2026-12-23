import {
  approvalListSchema,
  approvalRequestSchema,
  approvalResponseSchema,
  approvalSchema,
} from "@june/contracts/approvals";

import { checkSchema } from "./fixtures.ts";

checkSchema(
  "approvalRequest",
  approvalRequestSchema,
  { decision: "approve", sessionId: "s-1" },
  { decision: "approved", sessionId: "s-1" },
);

checkSchema(
  "approvalResponse",
  approvalResponseSchema,
  { approvalId: "a-1", decision: "denied" },
  { approvalId: "a-1", decision: "deny" },
);

const approval = {
  id: "a-1",
  sessionId: "s-1",
  callId: "c-1",
  tool: "memory.forget",
  args: {},
  status: "pending",
  createdAt: "2026-12-24T10:00:00.000Z",
};
checkSchema("approval", approvalSchema, approval, { ...approval, status: "open" });
checkSchema("approvalList", approvalListSchema, [approval], approval);
