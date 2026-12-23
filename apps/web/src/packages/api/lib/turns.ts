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
import type { FakeClock } from "./clock.ts";
import { createFaults, type FakeFaults } from "./faults.ts";
import { resumable } from "./resume.ts";
import { liveTurn, replayedTurn, replyText } from "./script.ts";
import type { ThreadStore } from "./store.ts";
import { createTurn, type Outcome, type Turn } from "./turn.ts";

export interface TurnsDeps {
  readonly store: ThreadStore;
  readonly clock: FakeClock;
  readonly random: () => number;
  readonly speed: number;
  readonly faults: FakeFaults;
}

/** The fake's running side: starting Turns and streaming them. */
export function createTurns({ store, clock, random, speed, faults }: TurnsDeps) {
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
    count += 1;
    const turnId = `fake-turn-${count}`;
    store.append(
      sessionId,
      message(sessionId, turnId, { role: "user", content: text, partial: false }),
    );
    const script = liveTurn({
      ids: { sessionId, turnId, traceId: `${turnId}-trace` },
      input: text,
      plan: decide(text, random),
      error: injected.takeTurnError(),
      wait,
    });
    return createTurn(script, (outcome) => settle(sessionId, turnId, outcome));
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
    if (event.type !== "tool_call") return [];
    const { callId, tool, args } = event;
    const result = events.find((e) => e.type === "tool_result" && e.callId === callId);
    const done = result?.type === "tool_result" ? result : undefined;
    return [
      {
        callId,
        parentCallId: null,
        tool,
        args,
        verdict: "allow",
        ok: done?.ok ?? null,
        output: done?.output ?? null,
      },
    ];
  });
}
