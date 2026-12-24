import type {
  cancelTurnResponseSchema,
  createSessionResponseSchema,
  messagePageSchema,
  threadPageSchema,
} from "@june/contracts/threads";
import { type Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { z } from "zod";

import { parseIdempotencyKey } from "../shared/inbound.ts";
import { LiveTurns } from "./live-turns.ts";
import {
  encodeSessionCursor,
  parseLastEventId,
  parseLimit,
  parseSendMessage,
  parseSessionCursor,
} from "./parser.ts";
import { replayTurn } from "./replay.ts";
import type { SessionsDeps, SessionsService } from "./service.ts";

const INVALID_CURSOR = "cursor is not valid";
const REJECTION_STATUS = { not_found: 404, denied: 422 } as const;

interface SseEvent {
  readonly id?: number;
  readonly event: string;
  readonly data: unknown;
}

/** Under Bun's 10s idle timeout, so a Turn waiting on an Approval or a slow tool keeps its connection. */
const HEARTBEAT_INTERVAL_MS = 5_000;
/** An SSE comment: clients skip it, and it counts as traffic on the socket. */
const HEARTBEAT_FRAME = ": ping\n\n";

/** Streams events as SSE; `signal` aborts when the client goes away. */
function sse(c: Context, open: (signal: AbortSignal) => AsyncIterable<SseEvent>): Response {
  return streamSSE(c, async (stream) => {
    const gone = new AbortController();
    stream.onAbort(() => gone.abort());
    const heartbeat = setInterval(
      () => void stream.write(HEARTBEAT_FRAME).catch(() => undefined),
      HEARTBEAT_INTERVAL_MS,
    );
    try {
      for await (const { id, event, data } of open(gone.signal)) {
        await stream.writeSSE({
          event,
          data: JSON.stringify(data),
          ...(id === undefined ? {} : { id: String(id) }),
        });
      }
    } finally {
      clearInterval(heartbeat);
    }
  });
}

interface SendContext {
  readonly deps: SessionsDeps;
  readonly service: SessionsService;
  readonly turns: LiveTurns;
}

interface TurnRequest {
  readonly sessionId: string;
  readonly content: string;
  /** The claimed Idempotency key, finished with the Turn's id once the Turn ends. */
  readonly key: string | undefined;
}

/** Starts the Turn in the registry and streams its log. The Turn runs on if the client leaves. */
async function streamNewTurn(
  c: Context,
  { deps, service, turns }: SendContext,
  { sessionId, content, key }: TurnRequest,
): Promise<Response> {
  // Opened before the Turn starts, so a cancel that arrives during the preparation reaches it.
  const live = turns.open(sessionId, key);
  const finishKey = async (turnId: string | undefined): Promise<void> => {
    if (key !== undefined) await deps.deduper?.finish(deps.userId, key, turnId);
  };
  const giveUp = async (): Promise<void> => {
    live.discard();
    await finishKey(undefined);
  };
  let turn: Awaited<ReturnType<SessionsService["sendMessage"]>>;
  try {
    turn = await service.sendMessage(sessionId, content, live.signal);
  } catch (error) {
    await giveUp();
    throw error;
  }
  if (!turn.ok) {
    await giveUp();
    return c.json({ error: turn.error }, REJECTION_STATUS[turn.reason]);
  }
  live.run({ events: turn.events, onEnd: finishKey });
  return sse(c, (signal) => live.read(0, signal));
}

/** `POST /sessions/:id/messages`: rate limit, validation, the Idempotency key, then the Turn. */
async function sendMessage(c: Context, context: SendContext): Promise<Response> {
  const { deps } = context;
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

  const sessionId = c.req.param("id")!;
  // Without a deduper the header is ignored.
  const key = deps.deduper ? idempotency.key : undefined;
  const decision =
    key === undefined ? undefined : await deps.deduper?.begin(deps.userId, key, sessionId);
  if (decision?.kind === "running")
    return c.json({ error: "a request with this Idempotency-Key is still running" }, 409);
  if (decision?.kind === "replay") {
    c.header("Idempotent-Replay", "true");
    return sse(c, () =>
      replayTurn(deps.sessions, deps.userId, decision.sessionId, decision.turnId),
    );
  }
  return streamNewTurn(c, context, { sessionId, content: input.content, key });
}

/**
 * `GET /sessions/:id/stream`: the log of the Turn sent under the `Idempotency-Key`, else of the one
 * named by `?turnId=`, else of the latest, after `Last-Event-ID`.
 */
function streamLog(c: Context, turns: LiveTurns): Response {
  const after = parseLastEventId(c.req.header("last-event-id"));
  if (!after.ok) return c.json({ error: after.error }, 400);
  const idempotency = parseIdempotencyKey(c.req.header("idempotency-key"));
  if (!idempotency.ok) return c.json({ error: idempotency.error }, 400);
  const sessionId = c.req.param("id")!;
  const live =
    idempotency.key === undefined
      ? turns.find(sessionId, c.req.query("turnId"))
      : turns.findByKey(sessionId, idempotency.key);
  if (!live) return c.json({ error: "no Turn to stream" }, 404);
  return sse(c, (signal) => live.read(after.id, signal));
}

/** Routes mounted at `/sessions`. */
export function sessionRoutes(deps: SessionsDeps, service: SessionsService): Hono {
  const turns = new LiveTurns(deps);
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

  routes.post("/:id/messages", (c) => sendMessage(c, { deps, service, turns }));

  routes.get("/:id/stream", (c) => streamLog(c, turns));

  routes.post("/:id/cancel", (c) => {
    const body = { cancelled: turns.cancel(c.req.param("id")) };
    return c.json(body satisfies z.input<typeof cancelTurnResponseSchema>);
  });

  return routes;
}
