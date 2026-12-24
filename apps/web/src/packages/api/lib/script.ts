import type { AskWords } from "@june/contracts/ask-words";
import type { StreamEventInput } from "@june/contracts/stream";
import { DENIED_BY_USER_TEXT, type ToolVerdict } from "@june/contracts/tool-calls";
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

/** A call as it happens. */
interface Call {
  readonly tool: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly gate2: ToolVerdict;
  /** What the call answers when it is not refused. */
  readonly output: string;
  readonly failed?: boolean;
  /** Put to the user before the call runs. */
  readonly question?: Pick<Question, "apply"> & { readonly words: AskWords };
  /** How long the call takes, when it takes any time. */
  readonly durationMs?: number;
  /** Makes the change, when the call has run. */
  readonly apply?: () => void;
  /** How its step ends, unless the user says no; as planned when absent. */
  readonly ended?: Partial<TraceStep>;
}

/** The call, its approval when it needs one, and its result. Returns false when the user says no. */
async function* callEvents(
  step: TraceStep,
  callId: string,
  call: Call,
  script: Script,
): AsyncGenerator<StreamEventInput, boolean> {
  const { tool, args, gate2, question, durationMs } = call;
  const { wait, stopped, trace, record } = script;
  record({ type: "tool_call", callId, tool, args, gate2 });
  yield { type: "tool_call", callId, tool, args: { ...args } };
  let approved = true;
  if (question) {
    // An approved call runs at once, so that a Stop never finds it between answer and result.
    const asked = { tool, args: { ...args }, ...question };
    approved = yield* approvalEvents(step, callId, asked, script);
  } else {
    // After the call, so that a Stop from here on lets the tool finish.
    yield moved(script, trace.run(step));
    if (durationMs !== undefined) await wait(durationMs);
  }
  if (approved && !stopped()) call.apply?.();
  // Before the result, as a stopped Turn ends on it.
  const done = trace.finish(step, approved ? call.ended : refused(step));
  const ran = gate2 !== "deny" && approved;
  const ok = ran && !call.failed;
  const output = approved ? call.output : DENIED_BY_USER_TEXT;
  record({ type: "tool_result", callId, ran, ok, output });
  yield { type: "tool_result", callId, ok, output };
  yield moved(script, done);
  return approved;
}

function toolEvents(step: TraceStep, callId: string, planned: PlannedTool, script: Script) {
  const question = planned.ask && { words: planned.ask };
  return callEvents(step, callId, { ...planned, question }, script);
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
  const { tool, args, output, apply } = planned;
  const ended = { status: "ok", code: `${step.code}\n\n${output}` } as const;
  const question = { words: args, apply };
  const call = { tool, args, gate2: "ask", output, question, ended } as const;
  const approved = yield* callEvents(step, callId, call, script);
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
