import { traceListQuerySchema } from "@june/contracts/traces";
import { Hono } from "hono";

import type { TracesService } from "./service.ts";

/** Routes mounted at `/traces`. */
export function traceRoutes(service: TracesService): Hono {
  const routes = new Hono();
  routes.get("/", async (c) => {
    const query = traceListQuerySchema.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "sessionId is not valid" }, 400);
    return c.json(await service.listTraces(query.data.sessionId));
  });
  routes.get("/:traceId", async (c) => {
    const traceSteps = await service.getTrace(c.req.param("traceId"));
    return traceSteps ? c.json(traceSteps) : c.json({ error: "trace not found" }, 404);
  });
  return routes;
}
