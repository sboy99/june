import { Hono } from "hono";

import { parseListQuery, parseMemoryId, parseWriteBody } from "./parser.ts";
import type { MemoriesService } from "./service.ts";

const NOT_FOUND = { error: "memory not found" };

/** Routes mounted at `/memories`. */
export function memoryRoutes(service: MemoriesService): Hono {
  const routes = new Hono();

  routes.get("/", async (c) => {
    const query = parseListQuery(c.req.query());
    if (!query.ok) return c.json({ error: query.error }, 400);
    return c.json(await service.list(query.kind));
  });

  routes.post("/", async (c) => {
    const body = parseWriteBody(await c.req.json().catch(() => undefined));
    if (!body.ok) return c.json({ error: body.error }, 400);
    const outcome = await service.create(body.input);
    if (outcome.status === "rejected") return c.json({ error: outcome.reason }, 422);
    return c.json(outcome.memory, 201);
  });

  routes.put("/:id", async (c) => {
    const body = parseWriteBody(await c.req.json().catch(() => undefined));
    if (!body.ok) return c.json({ error: body.error }, 400);
    const outcome = await service.supersede(parseMemoryId(c.req.param("id")), body.input);
    if (outcome.status === "not_found") return c.json(NOT_FOUND, 404);
    if (outcome.status === "rejected") return c.json({ error: outcome.reason }, 422);
    return c.json(outcome.memory);
  });

  routes.delete("/", async (c) => c.json(await service.forgetAll()));

  routes.delete("/:id", async (c) => {
    const outcome = await service.forget(parseMemoryId(c.req.param("id")));
    if (outcome === "not_found") return c.json(NOT_FOUND, 404);
    return c.body(null, 204);
  });

  return routes;
}
