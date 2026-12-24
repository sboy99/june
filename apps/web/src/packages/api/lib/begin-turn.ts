import type { SessionId } from "@june/contracts/ids";
import { JuneError } from "../errors.ts";
import { decide, TOOL_NAMES } from "./agent.ts";
import type { createApprovals } from "./approvals.ts";
import { createCallLog } from "./call-log.ts";
import type { FakeClock } from "./clock.ts";
import type { Plan, World } from "./plan.ts";
import { liveTurn, replayedTurn, type TurnError } from "./script.ts";
import { type FakeTurn, scriptedPlan } from "./scripted.ts";
import type { ThreadStore } from "./store.ts";
import { planTraceSteps } from "./trace-steps.ts";
import type { createTraces } from "./traces.ts";
import { createTurn, type Outcome, type Turn } from "./turn.ts";
import { storeOutcome, turnMessage } from "./turn-record.ts";

export interface BeginDeps {
  readonly store: ThreadStore;
  readonly clock: FakeClock;
  /** What June can see and change while deciding, in the thread the message is from. */
  readonly worldOf: (sessionId: SessionId) => World;
  readonly approvals: ReturnType<typeof createApprovals>;
  readonly traces: ReturnType<typeof createTraces>;
  readonly wait: (ms: number) => Promise<void>;
  readonly takeTurnError: () => TurnError | undefined;
  readonly scripted: readonly FakeTurn[];
}

/** Starts live Turns: stores the message, runs June on it, and records how it ended. */
export function createTurnStarter(deps: BeginDeps) {
  const { store, clock, worldOf, approvals, traces, wait, takeTurnError, scripted } = deps;
  let count = 0;

  return (sessionId: SessionId, text: string): Turn => {
    const scriptedTurn = scripted.find(({ message }) => message === text);
    const plan: Plan = scriptedTurn ? scriptedPlan(scriptedTurn) : decide(text, worldOf(sessionId));
    count += 1;
    const turnId = `fake-turn-${count}`;
    const traceId = `${turnId}-trace`;
    const ids = () => ({ sessionId, turnId, now: clock.now() });
    store.append(sessionId, turnMessage(ids(), { role: "user", content: text, partial: false }));
    const error = takeTurnError();
    const turning = { traceId, turnId, prompt: text, plan, offered: TOOL_NAMES };
    const trace = traces.open(
      { id: traceId, sessionId, prompt: text },
      planTraceSteps({ ...turning, failed: error !== undefined }),
    );
    const log = createCallLog();
    const script = liveTurn({
      ids: { sessionId, turnId, traceId },
      input: text,
      plan,
      error,
      trace,
      record: log.record,
      wait,
      stopped: () => turn.outcome() !== undefined,
      ask: (callId, ask) => approvals.open({ sessionId, turnId, callId, ...ask }),
    });
    const end = (outcome: Outcome) => {
      approvals.closeTurn(turnId);
      storeOutcome(store, ids(), outcome, log.calls());
      trace.close();
    };
    const turn: Turn = createTurn(script, end, approvals.isPending);
    return turn;
  };
}

/** The Turn a repeated idempotency key gets: the stored one again. */
export function replayOf(turn: Turn): Turn {
  const ended = turn.outcome();
  if (!ended) throw new JuneError("validation", "that request is still running", { status: 409 });
  return createTurn(replayedTurn(ended.events, ended.partial), () => {});
}
