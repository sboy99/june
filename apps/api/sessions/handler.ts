import type {
  createSessionResponseSchema,
  messagePageSchema,
  threadPageSchema,
} from "@june/contracts/threads";
import { type Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { z } from "zod";

import { parseIdempotencyKey } from "../shared/inbound.ts";
import { encodeSessionCursor, parseLimit, parseSendMessage, parseSessionCursor } from "./parser.ts";
import { replayTurn } from "./replay.ts";
import type { SessionsDeps, SessionsService } from "./service.ts";

const INVALID_CURSOR = "cursor is not valid";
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

  routes.get("/", async (c) => {
    const limit = parseLimit(c.req.query("limit"));
    if (!limit.ok) return c.json({ error: limit.error }, 400);
    const cursor = c.req.query("cursor");
    const after = cursor === undefined ? null : parseSessionCursor(cursor);
    if (cursor !== undefined && !after) return c.json({ error: INVALID_CURSOR }, 400);
    const { items, next } = await service.listSessions(after, limit.limit);
    const body = { items: [...items], nextCursor: next && encodeSessionCursor(next) };
    return c.json(body satisfies z.input<typeof threadPageSchema>);
  });

  routes.get("/:id/messages", async (c) => {
    const limit = parseLimit(c.req.query("limit"));
    if (!limit.ok) return c.json({ error: limit.error }, 400);
    const cursor = c.req.query("cursor") ?? null;
    const listed = await service.listMessages(c.req.param("id"), cursor, limit.limit);
    if (!listed.ok) {
      return listed.reason === "session_not_found"
        ? c.json({ error: "session not found" }, 404)
        : c.json({ error: INVALID_CURSOR }, 400);
    }
    const body = { items: [...listed.page.items], nextCursor: listed.page.nextCursor };
    return c.json(body satisfies z.input<typeof messagePageSchema>);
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
