import { Hono } from "hono";

import { parseListQuery } from "./parser.ts";
import { type MemoriesDeps, MemoriesService } from "./service.ts";

/** Routes mounted at `/memories`. */
export function memoryRoutes(deps: MemoriesDeps): Hono {
  const service = new MemoriesService(deps);
  const routes = new Hono();

  routes.get("/", async (c) => {
    const query = parseListQuery(c.req.query());
    if (!query.ok) return c.json({ error: query.error }, 400);
    return c.json(await service.list(query.kind));
  });

  routes.delete("/", async (c) => c.json(await service.forgetAll()));

  routes.delete("/:id", async (c) => {
    const outcome = await service.forget(c.req.param("id"));
    if (outcome === "not_found") return c.json({ error: "memory not found" }, 404);
    return c.body(null, 204);
  });

  return routes;
}
