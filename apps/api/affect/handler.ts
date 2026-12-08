import { Hono } from "hono";
import { resetAffect, viewAffect, type AffectDeps } from "./service.ts";

/** Routes mounted at `/affect`. */
export function affectRoutes(deps: AffectDeps): Hono {
  const routes = new Hono();

  routes.get("/", async (c) => c.json({ affect: await viewAffect(deps) }));

  routes.delete("/", async (c) => {
    await resetAffect(deps);
    return c.body(null, 204);
  });

  return routes;
}
