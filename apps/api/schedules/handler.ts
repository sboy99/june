import { Hono } from "hono";

import { parsePatchBody } from "./parser.ts";
import { type SchedulesDeps, SchedulesService } from "./service.ts";

const NOT_FOUND = { error: "schedule not found" };

/** Routes mounted at `/schedules`. There is no create route: Schedules are made by the `cronjob` tool. */
export function scheduleRoutes(deps: SchedulesDeps): Hono {
  const service = new SchedulesService(deps);
  const routes = new Hono();

  routes.get("/", async (c) => c.json(await service.list()));

  routes.delete("/:id", async (c) => {
    if ((await service.delete(c.req.param("id"))) === "not_found") return c.json(NOT_FOUND, 404);
    return c.body(null, 204);
  });

  routes.patch("/:id", async (c) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    const patch = parsePatchBody(body);
    if (!patch.ok) return c.json({ error: patch.error }, 400);
    const outcome = await service.setStatus(c.req.param("id"), patch.status);
    if (outcome === "not_found") return c.json(NOT_FOUND, 404);
    return c.json(outcome);
  });

  return routes;
}
