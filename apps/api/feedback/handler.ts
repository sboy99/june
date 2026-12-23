import type { feedbackResponseSchema } from "@june/contracts/threads";
import { Hono } from "hono";
import type { z } from "zod";

import { parseFeedback } from "./parser.ts";
import { type FeedbackDeps, giveThumbs } from "./service.ts";

/** Routes mounted at `/feedback`. */
export function feedbackRoutes(deps: FeedbackDeps): Hono {
  const routes = new Hono();

  routes.post("/", async (c) => {
    const input = parseFeedback(await c.req.json().catch(() => undefined));
    if (!input.ok) return c.json({ error: input.error }, 400);
    const outcome = await giveThumbs(deps, input.sessionId, input.turnId, input.kind);
    if (!outcome.ok) return c.json({ error: "turn not found" }, 404);
    const body = { id: outcome.feedbackId };
    return c.json(body satisfies z.input<typeof feedbackResponseSchema>, 201);
  });

  return routes;
}
