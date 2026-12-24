import type { StreamEvent } from "@june/contracts/stream";
import type { traceStepSchema } from "@june/contracts/traces";
import type { z } from "zod";
import type { Plan } from "./plan.ts";
import { FAKE_MODEL } from "./script.ts";

type StepInput = z.input<typeof traceStepSchema>;
type Draft = Omit<StepInput, "id" | "startMs" | "rows"> & { rows?: Record<string, string> };

/** How long the parts of a Turn that are not tool calls take, as in the prototype. */
const MS = { input: 50, context: 150, plan: 900, answer: 1000, write: 100, reply: 200 };

const CHARS_PER_TOKEN = 4;

const tokens = (text: string) => String(Math.ceil(text.length / CHARS_PER_TOKEN));

function toolDrafts(events: readonly StreamEvent[], plan: Plan): readonly Draft[] {
  const results = new Map(
    events.flatMap((event) => (event.type === "tool_result" ? [[event.callId, event]] : [])),
  );
  const calls = events.filter(
    (event) => event.type === "tool_call" || event.type === "approval_required",
  );
  return calls.map((call, index) => {
    const result = results.get(call.callId);
    const asked = call.type === "approval_required";
    const denied = plan.tools[index]?.denied;
    const durationMs = plan.tools[index]?.durationMs ?? 0;
    const args = JSON.stringify(call.args);
    return {
      kind: "tool",
      name: call.tool,
      callId: call.callId,
      durationMs,
      status: result?.ok ? "ok" : asked || denied ? "denied" : "fail",
      rows: { "gate 2": asked ? "ask" : denied ? "deny" : "allow", latency: `${durationMs} ms` },
      code: result ? `${args}\n\n${result.output}` : args,
    };
  });
}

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

function openingDrafts(prompt: string, events: readonly StreamEvent[]): readonly Draft[] {
  const offered = events.flatMap((event) => (event.type === "meta" ? (event.tools ?? []) : []));
  return [
    {
      kind: "input",
      name: "Your message",
      durationMs: MS.input,
      status: "ok",
      rows: { "gate 1": "pass", chars: String(prompt.length) },
      code: prompt,
    },
    {
      kind: "context",
      name: "Build context",
      durationMs: MS.context,
      status: "ok",
      rows: { "tools offered": String(offered.length) },
      code: offered.join("\n") || prompt,
    },
  ];
}

/** What the tools changed, then what June said. */
function closingDrafts(tools: readonly Draft[], reply: string, plan: Plan): readonly Draft[] {
  const ran = tools.filter((tool) => tool.status === "ok").length;
  const writes = plan.tools.slice(0, ran).flatMap((tool) => (tool.writes ? [tool.writes] : []));
  const states: readonly Draft[] = writes.map((write) => ({
    kind: "state",
    name: write,
    durationMs: MS.write,
    status: "ok",
    rows: { "gate 3": "pass" },
    code: write,
  }));
  if (!reply) return states;
  const sent: Draft = {
    kind: "reply",
    name: "Reply",
    durationMs: MS.reply,
    status: "ok",
    rows: { "gate 4": "pass", chars: String(reply.length) },
    code: reply,
  };
  return [...states, sent];
}

/** The steps of a Turn that has ended, one after the other. */
export function traceSteps(
  traceId: string,
  prompt: string,
  events: readonly StreamEvent[],
  plan: Plan,
): readonly StepInput[] {
  const tools = toolDrafts(events, plan);
  const reply = events.map((event) => (event.type === "delta" ? event.text : "")).join("");
  const failed = events.some((event) => event.type === "error");
  const calls = plan.tools.map((tool) => `${tool.tool} ${JSON.stringify(tool.args)}`).join("\n");
  const first = llmDraft({
    name: "Plan",
    durationMs: MS.plan,
    input: prompt,
    output: failed ? "" : tools.length ? calls : reply,
    stopReason: failed ? "error" : tools.length ? "tool_use" : "end_turn",
  });
  const answer =
    tools.length && reply
      ? [
          llmDraft({
            name: "Answer",
            durationMs: MS.answer,
            input: [prompt, ...plan.tools.map((tool) => tool.output)].join("\n"),
            output: reply,
            stopReason: "end_turn",
          }),
        ]
      : [];
  const drafts = [
    ...openingDrafts(prompt, events),
    first,
    ...tools,
    ...answer,
    ...closingDrafts(tools, reply, plan),
  ];

  let startMs = 0;
  return drafts.map(({ rows = {}, ...draft }, index) => {
    const step = {
      ...draft,
      id: `${traceId}-s${index + 1}`,
      startMs,
      rows: Object.entries(rows).map(([key, value]) => ({ key, value })),
    };
    startMs += draft.durationMs;
    return step;
  });
}
