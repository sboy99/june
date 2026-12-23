import { approvalRequestSchema, approvalResponseSchema } from "@june/contracts/approvals";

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
