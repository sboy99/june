import { Hono } from "hono";
import { safeErrorText, sha256Hex } from "@june/core";
import type { Envelope, IAuditLog } from "@june/core";
import type { Tracer } from "@june/obs";

const DEFAULT_USER_ID = "local";

export interface AppDeps {
  readonly audit: IAuditLog;
  readonly tracer: Tracer;
  /** Optional hook run on each echo request, e.g. to exercise a credential. */
  readonly onEcho?: (body: string) => void | Promise<void>;
}

/** Builds the Hono app from injected collaborators; the composition root supplies them. */
export function createApp({ audit, tracer, onEcho }: AppDeps): Hono {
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

  return app;
}
