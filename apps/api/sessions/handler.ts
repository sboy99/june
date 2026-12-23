import type { createSessionResponseSchema } from "@june/contracts/threads";
import { type Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { z } from "zod";

import { parseIdempotencyKey } from "../shared/inbound.ts";
import { parseSendMessage } from "./parser.ts";
import { replayTurn } from "./replay.ts";
import type { SessionsDeps, SessionsService } from "./service.ts";

const REJECTION_STATUS = { not_found: 404, denied: 422 } as const;

interface SseEvent {
  readonly event: string;
  readonly data: unknown;
}

interface Tracked {
  readonly abort: AbortController;
  /** The claimed Idempotency key, finished with the Turn's id once the stream ends. */
  readonly key: string | undefined;
}

/** Under Bun's 10s idle timeout, so a Turn waiting on an Approval or a slow tool keeps its connection. */
const HEARTBEAT_INTERVAL_MS = 5_000;
/** An SSE comment: clients skip it, and it counts as traffic on the socket. */
const HEARTBEAT_FRAME = ": ping\n\n";

/** Streams events as SSE. A `tracked` Turn is registered as in flight and settles its Idempotency key when the stream ends. */
function sse(
  c: Context,
  deps: SessionsDeps,
  events: AsyncIterable<SseEvent>,
  tracked?: Tracked,
): Response {
  return streamSSE(c, async (stream) => {
    const abort = tracked?.abort ?? new AbortController();
    stream.onAbort(() => abort.abort());
    let turnId: string | undefined;
    const heartbeat = setInterval(
      () => void stream.write(HEARTBEAT_FRAME).catch(() => undefined),
      HEARTBEAT_INTERVAL_MS,
    );
    const run = async (): Promise<void> => {
      for await (const { event, data } of events) {
        if (event === "meta") turnId = (data as { turnId: string }).turnId;
        await stream.writeSSE({ event, data: JSON.stringify(data) });
      }
    };
    try {
      await (tracked && deps.inFlight ? deps.inFlight.track(abort, run) : run());
    } finally {
      clearInterval(heartbeat);
      if (tracked?.key !== undefined) await deps.deduper?.finish(deps.userId, tracked.key, turnId);
    }
  });
}

/** Routes mounted at `/sessions`. */
export function sessionRoutes(deps: SessionsDeps, service: SessionsService): Hono {
  const routes = new Hono();

  routes.post("/", async (c) => {
    // The user comes from configuration; a client-supplied x-user-id is ignored.
    const body = { sessionId: await service.createSession() };
    return c.json(body satisfies z.input<typeof createSessionResponseSchema>, 201);
  });

  routes.post("/:id/messages", async (c) => {
    const limited = deps.limiter?.take(deps.userId);
    if (limited && !limited.allowed) {
      return c.json({ error: "rate limit exceeded" }, 429, {
        "Retry-After": String(limited.retryAfterSeconds),
      });
    }
    const input = parseSendMessage(await c.req.json().catch(() => undefined));
    if (!input.ok) return c.json({ error: input.error }, 400);
    const idempotency = parseIdempotencyKey(c.req.header("idempotency-key"));
    if (!idempotency.ok) return c.json({ error: idempotency.error }, 400);

    const sessionId = c.req.param("id");
    // Without a deduper the header is ignored.
    const key = deps.deduper ? idempotency.key : undefined;
    const decision =
      key === undefined ? undefined : await deps.deduper?.begin(deps.userId, key, sessionId);
    if (decision?.kind === "running")
      return c.json({ error: "a request with this Idempotency-Key is still running" }, 409);
    if (decision?.kind === "replay") {
      c.header("Idempotent-Replay", "true");
      return sse(
        c,
        deps,
        replayTurn(deps.sessions, deps.userId, decision.sessionId, decision.turnId),
      );
    }

    const abort = new AbortController();
    const releaseKey = async (): Promise<void> => {
      if (key !== undefined) await deps.deduper?.finish(deps.userId, key, undefined);
    };
    let turn: Awaited<ReturnType<SessionsService["sendMessage"]>>;
    try {
      turn = await service.sendMessage(sessionId, input.content, abort.signal);
    } catch (error) {
      await releaseKey();
      throw error;
    }
    if (!turn.ok) {
      await releaseKey();
      return c.json({ error: turn.error }, REJECTION_STATUS[turn.reason]);
    }
    return sse(c, deps, turn.events, { abort, key });
  });

  return routes;
}
