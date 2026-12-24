import type { StoredTrace, TracedToolCall } from "@june/core";

import type { TraceSpan } from "./steps.ts";

/**
 * What each model call of a trace put out, by span id, joined from the stored reply and Tool calls:
 * the calls it asked for, else, for the Turn's own Loop, the reply. Spans hold neither.
 */
export function llmOutputs(
  ordered: readonly TraceSpan[],
  trace: StoredTrace,
): ReadonlyMap<string, string> {
  const byId = new Map(ordered.map((span) => [span.spanId, span]));
  const loopOf = (span: TraceSpan): TraceSpan | undefined => {
    const parent = span.parentSpanId === undefined ? undefined : byId.get(span.parentSpanId);
    return parent === undefined || parent.name === "loop" ? parent : loopOf(parent);
  };
  const loops = ordered.filter((span) => span.name === "loop");
  return new Map(
    loops.flatMap((loop) => {
      const own = ordered.filter((span) => loopOf(span)?.spanId === loop.spanId);
      const reply = loopOf(loop) === undefined ? trace.reply : null;
      return outputsOfLoop(own, ordered, trace.toolCalls, reply);
    }),
  );
}

/** The outputs of one Loop, from the spans directly under it: its Steps and the calls they ran. */
function outputsOfLoop(
  own: readonly TraceSpan[],
  all: readonly TraceSpan[],
  stored: readonly TracedToolCall[],
  reply: string | null,
): [string, string][] {
  const calls = own.filter((span) => span.attributes["tool.record_id"] !== undefined);
  const steps = own.filter((span) => span.name === "step");
  let taken = 0;
  return steps.flatMap((step): [string, string][] => {
    // A Step says how many calls its model asked for; they run one after another, in that order.
    const asked = Number(step.attributes["step.tool_calls"] ?? 0);
    const ran = calls.slice(taken, taken + asked);
    taken += asked;
    const chat = all.findLast(
      (span) => span.name === "chat" && span.parentSpanId === step.spanId && succeeded(span),
    );
    const output = asked > 0 ? ran.map((span) => describe(span, stored)).join("\n\n") : reply;
    return chat && output ? [[chat.spanId, output]] : [];
  });
}

const succeeded = (span: TraceSpan): boolean => "status" in span && span.status.code === "ok";

function describe(span: TraceSpan, stored: readonly TracedToolCall[]): string {
  const call = stored.find((c) => c.recordId === span.attributes["tool.record_id"]);
  const args = call ? ` ${JSON.stringify(call.args, null, 2)}` : "";
  return `${String(span.attributes["tool.name"])}${args}`;
}
