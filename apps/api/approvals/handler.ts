import type { approvalResponseSchema } from "@june/contracts/approvals";
import { Hono } from "hono";
import type { z } from "zod";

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
    if (outcome === "decided") {
      const body = { approvalId, decision: input.decision };
      return c.json(body satisfies z.input<typeof approvalResponseSchema>, OUTCOME_STATUS.decided);
    }
    return c.json({ error: OUTCOME_ERROR[outcome] }, OUTCOME_STATUS[outcome]);
  });

  return routes;
}
