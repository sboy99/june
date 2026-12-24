import { errorName, SPAN_NAME } from "@june/core";
import type { Envelope } from "@june/core";
import type { TurnRunner } from "@june/turn";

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
  runner: TurnRunner,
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
    const prepared = await new TurnPreparer(deps, runner, envelope, root).prepare(content);
    if (!prepared.ok) {
      root.end();
      return prepared;
    }
    const execution = runner.execute({
      envelope,
      input: prepared.input,
      history: prepared.history,
      policy: deps.policy,
      signal,
      parent: root,
    });
    return {
      ok: true,
      events: withTraceSteps(
        deps,
        root.traceId,
        new TurnStream(deps, envelope, root, prepared, execution).run(),
      ),
    };
  } catch (error) {
    root.setError(errorName(error));
    root.end();
    throw error;
  }
}
