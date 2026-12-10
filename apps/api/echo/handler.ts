import { Hono } from "hono";

import type { EchoDeps, EchoService } from "./service.ts";

const DEFAULT_USER_ID = "local";

/** Routes mounted at `/echo`. */
export function echoRoutes(deps: EchoDeps, service: EchoService): Hono {
  const routes = new Hono();

  routes.post("/", async (c) => {
    const body = await service.echo({
      body: await c.req.text(),
      userId: c.req.header("x-user-id") || DEFAULT_USER_ID,
      sessionId: c.req.header("x-session-id") || deps.ids.next(),
    });
    return new Response(body, {
      headers: { "content-type": c.req.header("content-type") ?? "text/plain" },
    });
  });

  return routes;
}
