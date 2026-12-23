import type { StreamEvent } from "@june/contracts/stream";
import type { traceStepSchema } from "@june/contracts/traces";
import type { z } from "zod";
import type { Plan } from "./plan.ts";

type StepInput = z.input<typeof traceStepSchema>;
type Draft = Omit<StepInput, "id" | "startMs" | "rows"> & { rows?: Record<string, string> };

/** How long the parts of a Turn that are not tool calls take, as in the prototype. */
const MS = { input: 50, context: 150, plan: 900, answer: 1000, write: 100, reply: 200 };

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
    const refused = asked || plan.tools[index]?.denied;
    return {
      kind: "tool",
      name: call.tool,
      durationMs: plan.tools[index]?.durationMs ?? 0,
      status: result?.ok ? "ok" : refused ? "denied" : "fail",
      rows: { "gate 2": asked ? "ask" : "allow" },
      ...(result ? { code: result.output } : {}),
    };
  });
}

/** The steps of a Turn that has ended, one after the other. */
export function traceSteps(
  traceId: string,
  events: readonly StreamEvent[],
  plan: Plan,
): readonly StepInput[] {
  const tools = toolDrafts(events, plan);
  const reply = events.map((event) => (event.type === "delta" ? event.text : "")).join("");
  const failed = events.some((event) => event.type === "error");
  const ran = tools.filter((tool) => tool.status === "ok").length;
  const writes = plan.tools.slice(0, ran).flatMap((tool) => (tool.writes ? [tool.writes] : []));

  const drafts: readonly Draft[] = [
    { kind: "input", name: "Your message", durationMs: MS.input, status: "ok" },
    { kind: "context", name: "Build context", durationMs: MS.context, status: "ok" },
    { kind: "llm", name: "Plan", durationMs: MS.plan, status: failed ? "fail" : "ok" },
    ...tools,
    ...(tools.length && reply
      ? [{ kind: "llm" as const, name: "Answer", durationMs: MS.answer, status: "ok" as const }]
      : []),
    ...writes.map((write) => ({
      kind: "state" as const,
      name: write,
      durationMs: MS.write,
      status: "ok" as const,
    })),
    ...(reply
      ? [
          {
            kind: "reply" as const,
            name: "Reply",
            durationMs: MS.reply,
            status: "ok" as const,
            rows: { chars: String(reply.length) },
          },
        ]
      : []),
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
