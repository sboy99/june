import { Hono } from "hono";

import { sse } from "../shared/sse.ts";
import { type EventsDeps, liveEvents } from "./service.ts";

/** Routes mounted at `/events`. */
export function eventRoutes(deps: EventsDeps): Hono {
  const routes = new Hono();

  routes.get("/", (c) =>
    sse(c, async function* (gone) {
      for await (const data of liveEvents(deps, gone)) yield { event: data.type, data };
    }),
  );

  return routes;
}
