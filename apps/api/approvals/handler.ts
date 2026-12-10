import { Hono } from "hono";

import { parseAnswer } from "./parser.ts";
import { answerApproval, type ApprovalsDeps } from "./service.ts";

const OUTCOME_STATUS = { decided: 200, not_found: 404, already_decided: 409 } as const;
const OUTCOME_ERROR = {
  not_found: "approval not found",
  already_decided: "approval already decided",
} as const;

/** Routes mounted at `/approvals`. */
export function approvalRoutes(deps: ApprovalsDeps): Hono {
  const routes = new Hono();

  routes.post("/:id", async (c) => {
    const input = parseAnswer(await c.req.json().catch(() => undefined));
    if (!input.ok) return c.json({ error: input.error }, 400);

    const approvalId = c.req.param("id");
    const outcome = await answerApproval(deps, approvalId, input.decision, input.sessionId);
    if (outcome === "decided")
      return c.json({ approvalId, decision: input.decision }, OUTCOME_STATUS.decided);
    return c.json({ error: OUTCOME_ERROR[outcome] }, OUTCOME_STATUS[outcome]);
  });

  return routes;
}
