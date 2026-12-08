import { Hono } from "hono";
import { echo, type EchoDeps } from "./service.ts";

const DEFAULT_USER_ID = "local";

/** Routes mounted at `/echo`. */
export function echoRoutes(deps: EchoDeps): Hono {
  const routes = new Hono();

  routes.post("/", async (c) => {
    const body = await echo(deps, {
      body: await c.req.text(),
      userId: c.req.header("x-user-id") || DEFAULT_USER_ID,
      sessionId: c.req.header("x-session-id") || crypto.randomUUID(),
    });
    return new Response(body, {
      headers: { "content-type": c.req.header("content-type") ?? "text/plain" },
    });
  });

  return routes;
}
