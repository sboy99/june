import { type Context, Hono } from "hono";

import { parseCreateBody, parseUpdateBody } from "./parser.ts";
import type { Refusal, SchedulesService } from "./service.ts";

const NOT_FOUND = { error: "schedule not found" };

const readJson = (c: Context): Promise<unknown> => c.req.json().catch(() => undefined);

/** A refused write: 404 for a thread that is not the caller's, else 422 with the reason. */
const refuse = (c: Context, { refused, reason }: Refusal) =>
  c.json({ error: reason }, refused === "unknown_session" ? 404 : 422);

/** Routes mounted at `/schedules`. */
export function scheduleRoutes(service: SchedulesService): Hono {
  const routes = new Hono();

  routes.get("/", async (c) => c.json(await service.list()));

  routes.post("/", async (c) => {
    const body = parseCreateBody(await readJson(c));
    if (!body.ok) return c.json({ error: body.error }, 400);
    const outcome = await service.create(body.request);
    return "refused" in outcome ? refuse(c, outcome) : c.json(outcome, 201);
  });

  routes.delete("/:id", async (c) => {
    if ((await service.delete(c.req.param("id"))) === "not_found") return c.json(NOT_FOUND, 404);
    return c.body(null, 204);
  });

  routes.patch("/:id", async (c) => {
    const body = parseUpdateBody(await readJson(c));
    if (!body.ok) return c.json({ error: body.error }, 400);
    const outcome = await service.update(c.req.param("id"), body.request);
    if (outcome === "not_found") return c.json(NOT_FOUND, 404);
    return "refused" in outcome ? refuse(c, outcome) : c.json(outcome);
  });

  routes.post("/:id/run", async (c) => {
    if ((await service.runNow(c.req.param("id"))) === "not_found") return c.json(NOT_FOUND, 404);
    return c.body(null, 202);
  });

  return routes;
}
