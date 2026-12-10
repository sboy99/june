import { Hono } from "hono";

import type { AffectService } from "./service.ts";

/** Routes mounted at `/affect`. */
export function affectRoutes(service: AffectService): Hono {
  const routes = new Hono();

  routes.get("/", async (c) => c.json({ affect: await service.viewAffect() }));

  routes.delete("/", async (c) => {
    await service.resetAffect();
    return c.body(null, 204);
  });

  return routes;
}
