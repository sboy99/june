import { runListQuerySchema } from "@june/contracts/schedules";
import { Hono } from "hono";

import type { RunsService } from "./service.ts";

/** Routes mounted at `/runs`. */
export function runRoutes(service: RunsService): Hono {
  const routes = new Hono();
  routes.get("/", async (c) => {
    const query = runListQuerySchema.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "status or limit is not valid" }, 400);
    return c.json(await service.listRuns(query.data));
  });
  return routes;
}
