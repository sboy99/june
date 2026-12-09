import { Hono } from "hono";
import type { HealthService } from "@june/health";

export interface HealthDeps {
  readonly health: Pick<HealthService, "live" | "ready">;
}

/** `/healthz` (liveness) and `/readyz` (readiness), mounted at the root. Neither needs auth or a rate limit. */
export function healthRoutes({ health }: HealthDeps): Hono {
  const routes = new Hono();

  routes.get("/healthz", (c) => c.json(health.live()));

  routes.get("/readyz", async (c) => {
    const report = await health.ready();
    return c.json(report, report.ready ? 200 : 503);
  });

  return routes;
}
