import { safeErrorText, sha256Hex } from "@june/core";
import type { Envelope, IAuditLog, IClock, IIdGenerator, ILogger } from "@june/core";
import type { Tracer } from "@june/obs";

export interface EchoDeps {
  readonly audit: IAuditLog;
  readonly tracer: Tracer;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
  readonly logger?: ILogger;
  /** Optional hook run on each echo request, e.g. to exercise a credential. */
  readonly onEcho?: (body: string) => void | Promise<void>;
}

export interface EchoInput {
  readonly body: string;
  readonly userId: string;
  readonly sessionId: string;
}

export class EchoService {
  public constructor(private readonly deps: EchoDeps) {}

  /** Audits the request (hash only) under one span and returns the body unchanged. */
  public async echo({ body, userId, sessionId }: EchoInput): Promise<string> {
    const { audit, tracer, clock, onEcho, logger } = this.deps;
    const span = tracer.startSpan("api.echo");
    try {
      const envelope: Envelope = { userId, sessionId, traceId: span.traceId, principal: "user" };
      logger?.child({ ...envelope, spanId: span.spanId }).info("echo");
      span.setAttribute("june.user_id", userId);
      span.setAttribute("june.session_id", sessionId);
      await onEcho?.(body);
      await audit.append({
        envelope,
        action: "echo",
        payloadHash: await sha256Hex(body),
        occurredAt: clock.now().toISOString(),
      });
      return body;
    } catch (error) {
      span.setError(safeErrorText(error));
      throw error;
    } finally {
      span.end();
    }
  }
}
