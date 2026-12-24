import type { AskWords } from "@june/contracts/ask-words";
import type { StreamEventInput } from "@june/contracts/stream";
import { DENIED_BY_USER_TEXT } from "@june/contracts/tool-calls";
import type { TraceStep } from "@june/contracts/traces";
import { TOOL_NAMES } from "./agent.ts";
import type { OpenAsk } from "./approvals.ts";
import type { CallEvent } from "./call-log.ts";
import type { Plan, PlannedAsk, PlannedTool } from "./plan.ts";
import { DELTA_CHARS, DELTA_MS, FAKE_MODEL } from "./timing.ts";
import type { TurnTrace } from "./traces.ts";

const CHARS_PER_TOKEN = 4;

export type TurnError = Pick<Extract<StreamEventInput, { type: "error" }>, "code" | "message">;

type Question = Pick<OpenAsk, "tool" | "args" | "words" | "apply">;

export interface Script {
  readonly ids: { readonly sessionId: string; readonly turnId: string; readonly traceId: string };
  readonly input: string;
  readonly plan: Plan;
  /** The Turn's trace, moved on as the Turn goes. */
  readonly trace: TurnTrace;
  /** Keeps what the Turn will store of its calls. */
  readonly record: (event: CallEvent) => void;
  readonly error: TurnError | undefined;
  readonly wait: (ms: number) => Promise<void>;
  /** True once the Turn has ended: nothing more may be changed. */
  readonly stopped: () => boolean;
  /** Opens an ask. `decision` resolves with whether it was approved. */
  readonly ask: (
    callId: string,
    ask: Question,
  ) => { approvalId: string; decision: Promise<boolean> };
}

const tokens = (text: string) => Math.ceil(text.length / CHARS_PER_TOKEN);

type Events = AsyncGenerator<StreamEventInput>;

const moved = ({ ids }: Script, step: TraceStep): StreamEventInput => ({
  type: "trace_step",
  traceId: ids.traceId,
  step,
});

/** A step that takes its own time and does nothing that shows. */
async function* waitStep(step: TraceStep, script: Script): Events {
  yield moved(script, script.trace.run(step));
  await script.wait(step.durationMs);
  yield moved(script, script.trace.finish(step));
}

/** Puts the question to the user and waits, with the call's step running. True when approved. */
async function* approvalEvents(
  step: TraceStep,
  callId: string,
  question: Question & { readonly words: AskWords },
  script: Script,
): AsyncGenerator<StreamEventInput, boolean> {
  const { approvalId, decision } = script.ask(callId, question);
  const { tool, args, words } = question;
  yield { type: "approval_required", approvalId, callId, tool, args: { ...args }, ...words };
  yield moved(script, script.trace.run(step));
  return await decision;
}

/** How the call's step ends when the user says no. */
const refused = (step: TraceStep) =>
  ({ status: "denied", code: `${step.code}\n\n${DENIED_BY_USER_TEXT}` }) as const;

async function* toolEvents(
  step: TraceStep,
  callId: string,
  planned: PlannedTool,
  script: Script,
): Events {
  const { tool, args, durationMs, denied = false, failed = false, ask, apply } = planned;
  const { wait, stopped, trace, record } = script;
  const gate2 = denied ? "deny" : ask ? "ask" : "allow";
  record({ type: "tool_call", callId, tool, args, gate2 });
  yield { type: "tool_call", callId, tool, args: { ...args } };
  let approved = true;
  if (ask) {
    // An approved call runs at once, so that a Stop never finds it between answer and result.
    approved = yield* approvalEvents(step, callId, { tool, args, words: ask }, script);
  } else {
    // After the call, so that a Stop from here on lets the tool finish.
    yield moved(script, trace.run(step));
    await wait(durationMs);
  }
  const ran = !denied && approved;
  if (approved && !stopped()) apply?.();
  // Before the result, as a stopped Turn ends on it.
  const done = trace.finish(step, approved ? undefined : refused(step));
  const ok = ran && !failed;
  const output = approved ? planned.output : DENIED_BY_USER_TEXT;
  record({ type: "tool_result", callId, ran, ok, output });
  yield { type: "tool_result", callId, ok, output };
  yield moved(script, done);
}

async function* textEvents(text: string, { wait }: Script): Events {
  for (let at = 0; at < text.length; at += DELTA_CHARS) {
    await wait(DELTA_MS);
    yield { type: "delta", text: text.slice(at, at + DELTA_CHARS) };
  }
}

/** Asks after the reply, and returns what June says to the answer. */
async function* askEvents(
  step: TraceStep,
  callId: string,
  planned: PlannedAsk,
  script: Script,
): AsyncGenerator<StreamEventInput, string> {
  const { tool, args } = planned;
  script.record({ type: "tool_call", callId, tool, args, gate2: "ask" });
  yield { type: "tool_call", callId, tool, args: { ...args } };
  const question = { tool, args: { ...args }, words: args, apply: planned.apply };
  const approved = yield* approvalEvents(step, callId, question, script);
  const output = approved ? planned.output : DENIED_BY_USER_TEXT;
  const done = script.trace.finish(
    step,
    approved ? { status: "ok", code: `${step.code}\n\n${output}` } : refused(step),
  );
  script.record({ type: "tool_result", callId, ran: approved, ok: approved, output });
  yield { type: "tool_result", callId, ok: approved, output };
  yield moved(script, done);
  const answer = `\n\n${approved ? planned.approvedReply : planned.deniedReply}`;
  yield* textEvents(answer, script);
  return answer;
}

/** June's reply, as the reply step when there is one to make. */
async function* replyEvents(script: Script): Events {
  const { plan, trace } = script;
  const { reply } = trace.planned;
  if (!reply) return;
  yield moved(script, trace.run(reply));
  yield* textEvents(plan.reply, script);
  yield moved(script, trace.finish(reply));
}

/** The calls, then what June makes of them: her answer, what she writes down and her reply. */
async function* actEvents(script: Script, callId: (index: number) => string): Events {
  const { plan, trace } = script;
  const { tools, answer, writes } = trace.planned;
  for (const [index, tool] of plan.tools.entries()) {
    const step = tools[index];
    if (step) yield* toolEvents(step, callId(index), tool, script);
  }
  for (const step of [answer, ...writes]) {
    if (step) yield* waitStep(step, script);
  }
  yield* replyEvents(script);
}

/** The events of a live Turn, without their stream ids. */
export async function* liveTurn(script: Script): Events {
  const { ids, input, plan, error, trace } = script;
  yield { type: "meta", ...ids, tools: TOOL_NAMES };
  yield { type: "thinking" };
  for (const step of trace.pending) yield moved(script, step);
  yield* waitStep(trace.planned.input, script);
  yield* waitStep(trace.planned.context, script);
  yield* waitStep(trace.planned.plan, script);
  if (error) {
    yield { type: "error", ...error };
    return;
  }
  const callId = (index: number) => `${ids.turnId}-c${index + 1}`;
  yield* actEvents(script, callId);
  if (plan.warn) yield { type: "warn", message: plan.warn };
  const { ask } = trace.planned;
  const answer =
    plan.ask && ask ? yield* askEvents(ask, callId(plan.tools.length), plan.ask, script) : "";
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
