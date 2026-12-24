import type { Context } from "hono";
import { streamSSE } from "hono/streaming";

export interface SseEvent {
  readonly id?: number;
  readonly event: string;
  readonly data: unknown;
}

/** Under Bun's 10s idle timeout, so a stream with nothing to say keeps its connection. */
const HEARTBEAT_INTERVAL_MS = 5_000;
/** An SSE comment: clients skip it, and it counts as traffic on the socket. */
const HEARTBEAT_FRAME = ": ping\n\n";

/** Streams events as SSE; `signal` aborts when the client goes away. */
export function sse(c: Context, open: (signal: AbortSignal) => AsyncIterable<SseEvent>): Response {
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
