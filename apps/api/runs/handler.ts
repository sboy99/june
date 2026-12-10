import { Hono } from "hono";

import type { RunsService } from "./service.ts";

/** Routes mounted at `/runs`. */
export function runRoutes(service: RunsService): Hono {
  const routes = new Hono();
  routes.get("/", async (c) => c.json(await service.listRuns(c.req.query("scheduleId"))));
  return routes;
}
