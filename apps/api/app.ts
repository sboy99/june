import { Hono } from "hono";
import { safeErrorText, sha256Hex } from "@june/core";
import type { Envelope, IAuditLog, IModelGateway } from "@june/core";
import type { ContextBuilder } from "@june/context";
import type { Tracer } from "@june/obs";
import type { SessionManager } from "@june/session";
import { streamSSE } from "hono/streaming";
import { passThroughGates, startTurn, type TurnGates } from "./turn.ts";

const DEFAULT_USER_ID = "local";

export interface AppDeps {
  readonly audit: IAuditLog;
  readonly tracer: Tracer;
  readonly sessions: SessionManager;
  /** The single configured user (`JUNE_USER_ID`). */
  readonly userId: string;
  readonly gateway: IModelGateway;
  readonly context: ContextBuilder;
  /** Gate 1 and Gate 4 seams; defaults to pass-through until the guardrail tickets land. */
  readonly gates?: TurnGates;
  /** Optional hook run on each echo request, e.g. to exercise a credential. */
  readonly onEcho?: (body: string) => void | Promise<void>;
}

/** Builds the Hono app from injected collaborators; the composition root supplies them. */
export function createApp({ audit, tracer, sessions, userId, gateway, context, gates = passThroughGates, onEcho }: AppDeps): Hono {
  const app = new Hono();

  app.post("/echo", async (c) => {
    const body = await c.req.text();
    const span = tracer.startSpan("api.echo");
    try {
      const envelope: Envelope = {
        userId: c.req.header("x-user-id") || DEFAULT_USER_ID,
        sessionId: c.req.header("x-session-id") || crypto.randomUUID(),
        traceId: span.traceId,
        principal: "user",
      };
      span.setAttribute("june.user_id", envelope.userId);
      span.setAttribute("june.session_id", envelope.sessionId);
      await onEcho?.(body);
      await audit.append({
        envelope,
        action: "echo",
        payloadHash: await sha256Hex(body),
        occurredAt: new Date().toISOString(),
      });
      return new Response(body, {
        headers: { "content-type": c.req.header("content-type") ?? "text/plain" },
      });
    } catch (error) {
      span.setError(safeErrorText(error));
      throw error;
    } finally {
      span.end();
    }
  });

  app.post("/sessions", async (c) => {
    // The user comes from configuration; a client-supplied x-user-id is ignored.
    const session = await sessions.create(userId, "api");
    return c.json({ sessionId: session.id }, 201);
  });

  app.post("/sessions/:id/messages", async (c) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    const abort = new AbortController();
    const turn = await startTurn(
      { userId, sessions, gateway, context, gates, audit, tracer },
      c.req.param("id"),
      body,
      abort.signal,
    );
    if (!turn.ok) return c.json({ error: turn.error }, turn.status);
    return streamSSE(c, async (stream) => {
      stream.onAbort(() => abort.abort());
      for await (const { event, data } of turn.events) {
        await stream.writeSSE({ event, data: JSON.stringify(data) });
      }
    });
  });

  return app;
}
