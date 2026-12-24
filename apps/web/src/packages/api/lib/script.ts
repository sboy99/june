import type { StreamEventInput } from "@june/contracts/stream";
import { TOOL_NAMES } from "./agent.ts";
import type { Plan, PlannedAsk, PlannedTool } from "./plan.ts";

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
  /** True once the Turn has ended: nothing more may be changed. */
  readonly stopped: () => boolean;
  /** Opens an ask. `decision` resolves with whether it was approved. */
  readonly ask: (
    callId: string,
    ask: PlannedAsk,
  ) => { approvalId: string; decision: Promise<boolean> };
}

const tokens = (text: string) => Math.ceil(text.length / CHARS_PER_TOKEN);

type Events = AsyncGenerator<StreamEventInput>;

async function* toolEvents(
  callId: string,
  { tool, args, output, durationMs, denied = false, apply }: PlannedTool,
  { wait, stopped }: Script,
): Events {
  yield { type: "tool_call", callId, tool, args: { ...args } };
  await wait(durationMs);
  if (!stopped()) apply?.();
  yield { type: "tool_result", callId, ok: !denied, output };
}

async function* textEvents(text: string, { wait }: Script): Events {
  for (let at = 0; at < text.length; at += DELTA_CHARS) {
    await wait(DELTA_MS);
    yield { type: "delta", text: text.slice(at, at + DELTA_CHARS) };
  }
}

/** Waits for the user's answer, and returns what June says to it. */
async function* askEvents(
  callId: string,
  planned: PlannedAsk,
  script: Script,
): AsyncGenerator<StreamEventInput, string> {
  const { approvalId, decision } = script.ask(callId, planned);
  const { tool, args } = planned;
  yield { type: "approval_required", approvalId, callId, tool, args: { ...args }, ...args };
  const approved = await decision;
  const output = approved ? planned.output : "denied";
  yield { type: "tool_result", callId, ok: approved, output };
  const answer = `\n\n${approved ? planned.approvedReply : planned.deniedReply}`;
  yield* textEvents(answer, script);
  return answer;
}

/** The events of a live Turn, without their stream ids. */
export async function* liveTurn(script: Script): Events {
  const { ids, input, plan, error, wait } = script;
  yield { type: "meta", ...ids, tools: TOOL_NAMES };
  yield { type: "thinking" };
  await wait(THINK_MS);
  if (error) {
    yield { type: "error", ...error };
    return;
  }
  const callId = (index: number) => `${ids.turnId}-c${index + 1}`;
  for (const [index, tool] of plan.tools.entries()) {
    yield* toolEvents(callId(index), tool, script);
  }
  yield* textEvents(plan.reply, script);
  if (plan.warn) yield { type: "warn", message: plan.warn };
  const answer = plan.ask ? yield* askEvents(callId(plan.tools.length), plan.ask, script) : "";
  yield {
    type: "done",
    model: FAKE_MODEL,
    usage: { inputTokens: tokens(input), outputTokens: tokens(plan.reply + answer) },
    partial: false,
    stopReason: "end",
    steps: plan.tools.length + (plan.ask ? 2 : 1),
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
  if (text) yield { type: "delta", text };
  // A Turn that left no reply was cut short, whatever cut it.
  yield { type: "done", replayed: true, partial: partial || !text };
}

export function replyText(events: readonly StreamEventInput[]): string {
  return events.map((event) => (event.type === "delta" ? event.text : "")).join("");
}
