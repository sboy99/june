import { Hono } from "hono";

import { sse } from "../shared/sse.ts";
import { type EventsDeps, liveEvents } from "./service.ts";

/** Far above one user's tabs; each stream polls the database. */
const MAX_STREAMS = 32;
const RETRY_AFTER_SECONDS = "5";

/** Routes mounted at `/events`. */
export function eventRoutes(deps: EventsDeps): Hono {
  const routes = new Hono();
  const max = deps.maxStreams ?? MAX_STREAMS;
  let open = 0;

  routes.get("/", (c) => {
    // Unavailable rather than rate limited, so that the client tries again later.
    if (open >= max) {
      return c.json({ error: "too many event streams" }, 503, {
        "Retry-After": RETRY_AFTER_SECONDS,
      });
    }
    open += 1;
    return sse(c, async function* (gone) {
      try {
        for await (const data of liveEvents(deps, gone)) yield { event: data.type, data };
      } finally {
        open -= 1;
      }
    });
  });

  return routes;
}
