import { Hono } from "hono";
import type { Envelope, IAuditLog } from "@june/core";
import type { Tracer } from "@june/obs";

const DEFAULT_USER_ID = "local";

export interface AppDeps {
  readonly audit: IAuditLog;
  readonly tracer: Tracer;
}

const sha256Hex = (text: string): string => new Bun.CryptoHasher("sha256").update(text).digest("hex");

/** Builds the Hono app from injected collaborators; the composition root supplies them. */
export function createApp({ audit, tracer }: AppDeps): Hono {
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
      await audit.append({
        envelope,
        action: "echo",
        payloadHash: sha256Hex(body),
        occurredAt: new Date().toISOString(),
      });
      return new Response(body, {
        headers: { "content-type": c.req.header("content-type") ?? "text/plain" },
      });
    } catch (error) {
      span.setError(error instanceof Error ? error.message : "unknown error");
      throw error;
    } finally {
      span.end();
    }
  });

  return app;
}
