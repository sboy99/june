import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { parseSendMessage } from "./parser.ts";
import { createSession, sendMessage, type SessionsDeps } from "./service.ts";

const REJECTION_STATUS = { not_found: 404, denied: 422 } as const;

/** Routes mounted at `/sessions`. */
export function sessionRoutes(deps: SessionsDeps): Hono {
  const routes = new Hono();

  routes.post("/", async (c) => {
    // The user comes from configuration; a client-supplied x-user-id is ignored.
    return c.json({ sessionId: await createSession(deps) }, 201);
  });

  routes.post("/:id/messages", async (c) => {
    const input = parseSendMessage(await c.req.json().catch(() => undefined));
    if (!input.ok) return c.json({ error: input.error }, 400);

    const abort = new AbortController();
    const turn = await sendMessage(deps, c.req.param("id"), input.content, abort.signal);
    if (!turn.ok) return c.json({ error: turn.error }, REJECTION_STATUS[turn.reason]);
    return streamSSE(c, async (stream) => {
      stream.onAbort(() => abort.abort());
      const run = async (): Promise<void> => {
        for await (const { event, data } of turn.events) {
          await stream.writeSSE({ event, data: JSON.stringify(data) });
        }
      };
      await (deps.inFlight ? deps.inFlight.track(abort, run) : run());
    });
  });

  return routes;
}
