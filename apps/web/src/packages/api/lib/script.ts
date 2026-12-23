import type { StreamEventInput } from "@june/contracts/stream";
import { type Plan, TOOL_NAMES } from "./agent.ts";

export const FAKE_MODEL = "claude-sonnet-5-5";
const THINK_MS = 600;
const DELTA_MS = 16;
const DELTA_CHARS = 3;
const CHARS_PER_TOKEN = 4;

export type TurnError = Pick<Extract<StreamEventInput, { type: "error" }>, "code" | "message">;

export interface Script {
  readonly ids: { readonly sessionId: string; readonly turnId: string; readonly traceId: string };
  readonly input: string;
  readonly plan: Plan;
  readonly error: TurnError | undefined;
  readonly wait: (ms: number) => Promise<void>;
}

const tokens = (text: string) => Math.ceil(text.length / CHARS_PER_TOKEN);

/** The events of a live Turn, without their stream ids. */
export async function* liveTurn({
  ids,
  input,
  plan,
  error,
  wait,
}: Script): AsyncGenerator<StreamEventInput> {
  yield { type: "meta", ...ids, tools: TOOL_NAMES };
  yield { type: "thinking" };
  await wait(THINK_MS);
  if (error) {
    yield { type: "error", ...error };
    return;
  }
  for (const [index, { tool, args, output, durationMs }] of plan.tools.entries()) {
    const callId = `${ids.turnId}-c${index + 1}`;
    yield { type: "tool_call", callId, tool, args: { ...args } };
    await wait(durationMs);
    yield { type: "tool_result", callId, ok: true, output };
  }
  for (let at = 0; at < plan.reply.length; at += DELTA_CHARS) {
    await wait(DELTA_MS);
    yield { type: "delta", text: plan.reply.slice(at, at + DELTA_CHARS) };
  }
  if (plan.warn) yield { type: "warn", message: plan.warn };
  yield {
    type: "done",
    model: FAKE_MODEL,
    usage: { inputTokens: tokens(input), outputTokens: tokens(plan.reply) },
    partial: false,
    stopReason: "end",
    steps: plan.tools.length + 1,
  };
}

/** What a repeated idempotency key streams: the stored Turn again, as the server replays it. */
export async function* replayedTurn(
  events: readonly StreamEventInput[],
  partial: boolean,
): AsyncGenerator<StreamEventInput> {
  const meta = events.find((event) => event.type === "meta");
  if (!meta) return;
  const { sessionId, turnId, traceId } = meta;
  yield { type: "meta", sessionId, turnId, traceId };
  const text = replyText(events);
  if (!text) return;
  yield { type: "delta", text };
  yield { type: "done", replayed: true, partial };
}

export function replyText(events: readonly StreamEventInput[]): string {
  return events.map((event) => (event.type === "delta" ? event.text : "")).join("");
}
