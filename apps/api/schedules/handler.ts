import { Hono } from "hono";

import { parsePatchBody } from "./parser.ts";
import { deleteSchedule, listSchedules, type SchedulesDeps, setScheduleStatus } from "./service.ts";

const NOT_FOUND = { error: "schedule not found" };

/** Routes mounted at `/schedules`. There is no create route: Schedules are made by the `cronjob` tool. */
export function scheduleRoutes(deps: SchedulesDeps): Hono {
  const routes = new Hono();

  routes.get("/", async (c) => c.json(await listSchedules(deps)));

  routes.delete("/:id", async (c) => {
    if ((await deleteSchedule(deps, c.req.param("id"))) === "not_found")
      return c.json(NOT_FOUND, 404);
    return c.body(null, 204);
  });

  routes.patch("/:id", async (c) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    const patch = parsePatchBody(body);
    if (!patch.ok) return c.json({ error: patch.error }, 400);
    const outcome = await setScheduleStatus(deps, c.req.param("id"), patch.status);
    if (outcome === "not_found") return c.json(NOT_FOUND, 404);
    return c.json(outcome);
  });

  return routes;
}
