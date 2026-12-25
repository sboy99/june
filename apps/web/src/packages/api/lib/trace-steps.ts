import { type TraceStep, traceStepSchema } from "@june/contracts/traces";
import type { z } from "zod";
import type { Plan, PlannedAsk, PlannedTool } from "./plan.ts";
import { DELTA_CHARS, DELTA_MS, FAKE_MODEL, THINK_MS } from "./timing.ts";

type Draft = Omit<z.input<typeof traceStepSchema>, "id" | "startMs" | "rows"> & {
  rows?: Record<string, string>;
};

/** How long the parts of a Turn that are not tool calls take, as in the prototype. */
const INPUT_MS = 50;
const CONTEXT_MS = 150;
const MS = {
  input: INPUT_MS,
  context: CONTEXT_MS,
  /** The rest of the time June thinks before she acts. */
  plan: THINK_MS - INPUT_MS - CONTEXT_MS,
  answer: 400,
  write: 100,
};

const CHARS_PER_TOKEN = 4;

const tokens = (text: string) => String(Math.ceil(text.length / CHARS_PER_TOKEN));

/** A Turn's steps, each as it ends if all goes well. */
export interface PlannedTraceSteps {
  readonly input: TraceStep;
  readonly context: TraceStep;
  readonly plan: TraceStep;
  readonly tools: readonly TraceStep[];
  readonly answer: TraceStep | undefined;
  readonly writes: readonly TraceStep[];
  /** There when there is a reply for Gate 4 to read. */
  readonly gate4: TraceStep | undefined;
  readonly reply: TraceStep | undefined;
  /** Last, as June asks after she has replied. Denied until the user approves. */
  readonly ask: TraceStep | undefined;
}

export const inOrder = (traceSteps: PlannedTraceSteps): readonly TraceStep[] =>
  [
    traceSteps.input,
    traceSteps.context,
    traceSteps.plan,
    ...traceSteps.tools,
    traceSteps.answer,
    ...traceSteps.writes,
    traceSteps.gate4,
    traceSteps.reply,
    traceSteps.ask,
  ].filter((traceStep) => traceStep !== undefined);

function toolDraft({ tool, args, output, durationMs, gate2, failed }: PlannedTool): Draft {
  return {
    kind: "tool",
    name: tool,
    durationMs,
    status: gate2 === "deny" ? "denied" : failed ? "fail" : "ok",
    rows: { "gate 2": gate2, latency: `${durationMs} ms` },
    code: `${JSON.stringify(args)}\n\n${output}`,
  };
}

const askDraft = ({ tool, args }: PlannedAsk): Draft => ({
  kind: "tool",
  name: tool,
  durationMs: 0,
  status: "denied",
  rows: { "gate 2": "ask" },
  code: JSON.stringify(args),
});

type Llm = {
  readonly name: string;
  readonly durationMs: number;
  readonly input: string;
  readonly output: string;
  readonly stopReason: "tool_use" | "end_turn" | "error";
};

function llmDraft({ name, durationMs, input, output, stopReason }: Llm): Draft {
  return {
    kind: "llm",
    name,
    durationMs,
    status: stopReason === "error" ? "fail" : "ok",
    rows: {
      model: FAKE_MODEL,
      "tokens in": tokens(input),
      "tokens out": tokens(output),
      latency: `${durationMs} ms`,
      "stop reason": stopReason,
    },
    code: output || input,
  };
}

export type Turning = {
  readonly traceId: string;
  readonly turnId: string;
  readonly prompt: string;
  readonly plan: Plan;
  /** Names of the tools offered to the model. */
  readonly offered: readonly string[];
  /** The model cannot be reached. */
  readonly failed: boolean;
};

function openingDrafts({ prompt, offered }: Turning) {
  const input: Draft = {
    kind: "input",
    name: "Your message",
    durationMs: MS.input,
    status: "ok",
    rows: { "gate 1": "pass", chars: String(prompt.length) },
    code: prompt,
  };
  const context: Draft = {
    kind: "context",
    name: "Build context",
    durationMs: MS.context,
    status: "ok",
    rows: { "tools offered": String(offered.length) },
    code: offered.join("\n") || prompt,
  };
  return { input, context };
}

function modelDrafts({ prompt, plan, failed }: Turning) {
  const uses = plan.tools.length > 0 || plan.ask !== undefined;
  const calls = [...plan.tools, ...(plan.ask ? [plan.ask] : [])];
  const asked = calls.map((call) => `${call.tool} ${JSON.stringify(call.args)}`).join("\n");
  const first = llmDraft({
    name: "Plan",
    durationMs: MS.plan,
    input: prompt,
    output: failed ? "" : uses ? asked : plan.reply,
    stopReason: failed ? "error" : uses ? "tool_use" : "end_turn",
  });
  const answer =
    plan.tools.length && plan.reply
      ? llmDraft({
          name: "Answer",
          durationMs: MS.answer,
          input: [prompt, ...plan.tools.map((tool) => tool.output)].join("\n"),
          output: plan.reply,
          stopReason: "end_turn",
        })
      : undefined;
  return { first, answer };
}

/** What the tools change, then what June says. */
function closingDrafts({ tools, reply }: Plan) {
  const writes = tools.flatMap((tool): Draft[] =>
    tool.writes && tool.gate2 !== "deny"
      ? [
          {
            kind: "state",
            name: tool.writes,
            durationMs: MS.write,
            status: "ok",
            rows: { "gate 3": "pass" },
            code: tool.writes,
          },
        ]
      : [],
  );
  const sent: Draft = {
    kind: "reply",
    name: "Reply",
    durationMs: Math.ceil(reply.length / DELTA_CHARS) * DELTA_MS,
    status: "ok",
    rows: { chars: String(reply.length) },
    code: reply,
  };
  const guard: Draft = {
    kind: "context",
    name: "gate4",
    durationMs: 0,
    status: "ok",
    rows: { "gate 4": "pass" },
  };
  return { writes, gate4: reply ? guard : undefined, reply: reply ? sent : undefined };
}

/** Every step of a Turn, known before it runs, one after the other. */
export function planTraceSteps(turning: Turning): PlannedTraceSteps {
  const { traceId, plan } = turning;
  let count = 0;
  let startMs = 0;
  const traceStep = ({ rows = {}, ...draft }: Draft): TraceStep => {
    count += 1;
    const placed = {
      ...draft,
      id: `${traceId}-s${count}`,
      startMs,
      rows: Object.entries(rows).map(([key, value]) => ({ key, value })),
    };
    startMs += draft.durationMs;
    return traceStepSchema.parse(placed);
  };
  const callStep = (draft: Draft, index: number) =>
    traceStep({ ...draft, callId: `${turning.turnId}-c${index + 1}` });

  // In the order they run: each takes its place on the time line from those before it.
  const { input, context } = openingDrafts(turning);
  const { first, answer } = modelDrafts(turning);
  const { writes, gate4, reply } = closingDrafts(plan);
  return {
    input: traceStep(input),
    context: traceStep(context),
    plan: traceStep(first),
    tools: plan.tools.map((tool, index) => callStep(toolDraft(tool), index)),
    answer: answer && traceStep(answer),
    writes: writes.map(traceStep),
    gate4: gate4 && traceStep(gate4),
    reply: reply && traceStep(reply),
    ask: plan.ask && callStep(askDraft(plan.ask), plan.tools.length),
  };
}
