import { Hono } from "hono";

import { listRuns, type RunsDeps } from "./service.ts";

/** Routes mounted at `/runs`. */
export function runRoutes(deps: RunsDeps): Hono {
  const routes = new Hono();
  routes.get("/", async (c) => c.json(await listRuns(deps, c.req.query("scheduleId"))));
  return routes;
}
