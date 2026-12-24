import { errorName, SPAN_NAME } from "@june/core";
import type { Envelope } from "@june/core";

import type { TurnDeps } from "./deps.ts";
import type { TurnEvent } from "./events.ts";
import { type Rejected, TurnPreparer } from "./preparer.ts";
import { withTraceSteps } from "./trace-feed.ts";
import { TurnStream } from "./turn-stream.ts";

export type StartedTurn =
  Rejected | { readonly ok: true; readonly events: AsyncGenerator<TurnEvent> };

/** Runs everything that can reject a request before a stream starts, then returns the event stream. */
export async function startTurn(
  deps: TurnDeps,
  sessionId: string,
  content: string,
  signal: AbortSignal,
): Promise<StartedTurn> {
  const root = deps.tracer.startSpan(SPAN_NAME.turn);
  const envelope: Envelope = {
    userId: deps.userId,
    sessionId,
    traceId: root.traceId,
    principal: "user",
  };
  try {
    const prepared = await new TurnPreparer(deps, envelope, root).prepare(content);
    if (!prepared.ok) {
      root.end();
      return prepared;
    }
    return {
      ok: true,
      events: withTraceSteps(
        deps,
        root.traceId,
        new TurnStream(deps, envelope, root, prepared, signal).run(),
      ),
    };
  } catch (error) {
    root.setError(errorName(error));
    root.end();
    throw error;
  }
}
