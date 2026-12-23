import type { SessionId } from "@june/contracts/ids";
import {
  type Message,
  messageSchema,
  sendMessageRequestSchema,
  type ToolCall,
} from "@june/contracts/threads";
import type { SendMessageInput, SendOptions, StreamOptions } from "../client.ts";
import { JuneError } from "../errors.ts";
import { decide } from "./agent.ts";
import type { createApprovals } from "./approvals.ts";
import type { FakeClock } from "./clock.ts";
import { createFaults, type FakeFaults } from "./faults.ts";
import type { Plan, World } from "./plan.ts";
import { resumable } from "./resume.ts";
import { liveTurn, replayedTurn, replyText } from "./script.ts";
import type { ThreadStore } from "./store.ts";
import type { createTraces } from "./traces.ts";
import { createTurn, type Outcome, type Turn } from "./turn.ts";

export interface TurnsDeps {
  readonly store: ThreadStore;
  readonly clock: FakeClock;
  /** What June can see and change while deciding, in the thread the message is from. */
  readonly worldOf: (sessionId: SessionId) => World;
  readonly approvals: ReturnType<typeof createApprovals>;
  readonly traces: ReturnType<typeof createTraces>;
  readonly speed: number;
  readonly faults: FakeFaults;
}

/** The fake's running side: starting Turns and streaming them. */
export function createTurns(deps: TurnsDeps) {
  const { store, clock, worldOf, approvals, traces, speed, faults } = deps;
  const injected = createFaults(faults);
  const latest = new Map<SessionId, Turn>();
  const keyed = new Map<string, Turn>();
  let count = 0;

  const wait = (ms: number) => clock.sleep(ms / speed);

  const message = (
    sessionId: SessionId,
    turnId: string,
    fields: Pick<Message, "role" | "content" | "partial"> & { toolCalls?: ToolCall[] },
  ): Message =>
    messageSchema.parse({
      id: fields.role === "user" ? turnId : `${turnId}-reply`,
      sessionId,
      kind: "chat",
      traceId: `${turnId}-trace`,
      createdAt: new Date(clock.now()).toISOString(),
      toolCalls: [],
      ...fields,
    });

  /** Stores what the Turn produced: on its reply, or on the user message when there is none. */
  const settle = (sessionId: SessionId, turnId: string, { events, partial }: Outcome) => {
    const content = replyText(events);
    const calls = toolCallsOf(events);
    if (content) {
      store.append(
        sessionId,
        message(sessionId, turnId, { role: "assistant", content, partial, toolCalls: calls }),
      );
    } else if (calls.length > 0) {
      store.setToolCalls(sessionId, turnId, calls);
    }
  };

  const replayOf = (turn: Turn): Turn => {
    const ended = turn.outcome();
    if (!ended) throw new JuneError("validation", "that request is still running", { status: 409 });
    return createTurn(replayedTurn(ended.events, ended.partial), () => {});
  };

  const begin = (sessionId: SessionId, text: string): Turn => {
    const plan: Plan = decide(text, worldOf(sessionId));
    count += 1;
    const turnId = `fake-turn-${count}`;
    store.append(
      sessionId,
      message(sessionId, turnId, { role: "user", content: text, partial: false }),
    );
    const script = liveTurn({
      ids: { sessionId, turnId, traceId: `${turnId}-trace` },
      input: text,
      plan,
      error: injected.takeTurnError(),
      wait,
      stopped: () => turn.outcome() !== undefined,
      ask: (callId, { tool, args, apply }) =>
        approvals.open({ sessionId, turnId, callId, tool, args, apply }),
    });
    const turn: Turn = createTurn(script, (outcome) => {
      approvals.closeTurn(turnId);
      settle(sessionId, turnId, outcome);
      const id = `${turnId}-trace`;
      traces.record({ id, sessionId, prompt: text, events: outcome.events }, plan);
    });
    return turn;
  };

  return {
    async send(threadId: SessionId, input: SendMessageInput, options: SendOptions = {}) {
      store.get(threadId);
      const request = sendMessageRequestSchema.safeParse({ content: input.text });
      if (!request.success) throw new JuneError("validation", "a message cannot be empty");
      const key = input.idempotencyKey && `${threadId}:${input.idempotencyKey}`;
      const earlier = key ? keyed.get(key) : undefined;
      const turn = earlier ? replayOf(earlier) : begin(threadId, request.data.content);
      if (key && !earlier) keyed.set(key, turn);
      latest.set(threadId, turn);
      abortWith(turn, options.signal);
    },

    async *stream(threadId: SessionId, { lastEventId, signal }: StreamOptions = {}) {
      store.get(threadId);
      const turn = latest.get(threadId);
      if (!turn) throw new JuneError("not_found", "no Turn to stream");
      abortWith(turn, signal);
      yield* resumable((after) => injected.connection(turn.read(after, signal)), {
        lastEventId,
        signal,
        sleep: wait,
      });
    },
  };
}

function abortWith(turn: Turn, signal: AbortSignal | undefined): void {
  if (signal?.aborted) turn.abort();
  signal?.addEventListener("abort", turn.abort, { once: true });
}

function toolCallsOf(events: Outcome["events"]): ToolCall[] {
  return events.flatMap((event) => {
    if (event.type !== "tool_call" && event.type !== "approval_required") return [];
    const { callId, tool, args } = event;
    const result = events.find((e) => e.type === "tool_result" && e.callId === callId);
    const done = result?.type === "tool_result" ? result : undefined;
    const asked = event.type === "approval_required";
    // A call that was refused never ran, so it has no outcome.
    const ran = done?.ok ? done : undefined;
    return [
      {
        callId,
        parentCallId: null,
        tool,
        args,
        verdict: asked ? "ask" : done && !done.ok ? "deny" : "allow",
        ok: ran?.ok ?? null,
        output: ran?.output ?? null,
      },
    ];
  });
}
