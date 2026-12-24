import type { traceStepSchema } from "@june/contracts/traces";
import type { OpenSpanData, SpanData, StoredTrace } from "@june/core";
import type { z } from "zod";

import { llmOutputs } from "./llm-output.ts";

export type Step = z.input<typeof traceStepSchema>;
/** An ended span, or one still open. */
export type TraceSpan = SpanData | OpenSpanData;
type Kind = Step["kind"];

/** The kind of each span name; docs/architecture.md holds the same table. */
const KINDS: Readonly<Record<string, Kind>> = {
  gate1: "input",
  chat: "llm",
  "tools.load": "tool",
  "tool_call.refused": "tool",
  "message.store": "state",
  "approval.wait": "state",
  "extract.apply": "state",
  reply: "reply",
};

/** A `tool.<name>` span ran a tool, except `tool.retry`, one more attempt inside that span. */
function kindOf(name: string): Kind {
  const listed = KINDS[name];
  if (listed) return listed;
  if (name.startsWith("tool.") && name !== "tool.retry") return "tool";
  if (name.startsWith("job.") || name === "reflection.run") return "job";
  return "context";
}

/** Attributes shown under the inspector's own row keys; any other keeps its attribute name. */
const ROW_KEYS: Readonly<Record<string, string>> = {
  "gen_ai.request.model": "model",
  "gen_ai.usage.input_tokens": "tokens in",
  "gen_ai.usage.output_tokens": "tokens out",
  "gen_ai.response.finish_reason": "stop reason",
  "loop.stop_reason": "stop reason",
  "gate1.verdict": "gate 1",
  "gate2.verdict": "gate 2",
  "gate4.verdict": "gate 4",
  "step.tool_calls": "tool calls",
};

/** Attributes that only join a span to stored data; they are not shown. */
const JOIN_ATTRIBUTES: ReadonlySet<string> = new Set(["tool.call_id", "tool.record_id"]);

/**
 * One step per span, ended or open, in start order (a parent before a child that started in the same
 * millisecond); `startMs` counts from the trace's earliest span.
 */
export function toSteps(trace: StoredTrace, open: readonly OpenSpanData[] = []): Step[] {
  const stored = new Set(trace.spans.map((span) => span.spanId));
  const spans: readonly TraceSpan[] = [
    ...trace.spans,
    ...open.filter((span) => !stored.has(span.spanId)),
  ];
  const parents = new Map(spans.map((s) => [s.spanId, s.parentSpanId]));
  const depth = (id: string): number => {
    const parent = parents.get(id);
    return parent === undefined ? 0 : 1 + depth(parent);
  };
  const ordered = [...spans].sort(
    (a, b) => a.startTimeMs - b.startTimeMs || depth(a.spanId) - depth(b.spanId),
  );
  const origin = ordered[0]?.startTimeMs ?? 0;
  const outputs = llmOutputs(ordered, trace);
  return ordered.map((span) =>
    "endTimeMs" in span ? toStep(span, origin, trace, outputs) : toRunningStep(span, origin),
  );
}

/** A step not yet ended says nothing of how it went. */
function toRunningStep(span: OpenSpanData, originMs: number): Step {
  return {
    ...identityOf(span),
    startMs: span.startTimeMs - originMs,
    durationMs: 0,
    status: "running",
    rows: [],
  };
}

function identityOf({ spanId, name, attributes }: TraceSpan) {
  const callId = attributes["tool.call_id"];
  return {
    id: spanId,
    name,
    kind: kindOf(name),
    ...(typeof callId === "string" && callId !== "" ? { callId } : {}),
  };
}

function toStep(
  span: SpanData,
  originMs: number,
  trace: StoredTrace,
  outputs: ReadonlyMap<string, string>,
): Step {
  const identity = identityOf(span);
  const durationMs = Math.max(0, span.endTimeMs - span.startTimeMs);
  const code = outputs.get(span.spanId) ?? codeOf(span, identity.kind, trace);
  return {
    ...identity,
    startMs: span.startTimeMs - originMs,
    durationMs,
    status: statusOf(span),
    rows: rowsOf(span, identity.kind, durationMs),
    ...(code === undefined ? {} : { code }),
  };
}

function statusOf({ attributes, status }: SpanData): Step["status"] {
  const denied = Object.entries(attributes).some(
    ([key, value]) => /^gate\d\.verdict$/.test(key) && value === "deny",
  );
  if (denied) return "denied";
  return status.code === "error" ? "fail" : "ok";
}

function rowsOf({ attributes }: SpanData, kind: Kind, durationMs: number): Step["rows"] {
  const rows = Object.entries(attributes)
    .filter(([key]) => !JOIN_ATTRIBUTES.has(key))
    .map(([key, value]) => ({ key: ROW_KEYS[key] ?? key, value: String(value) }));
  return kind === "llm" || kind === "tool"
    ? [...rows, { key: "latency", value: `${durationMs} ms` }]
    : rows;
}

/** The stored (redacted, capped) text the step is about; spans themselves hold none. */
function codeOf(span: SpanData, kind: Kind, trace: StoredTrace): string | undefined {
  if (kind === "input") return trace.prompt;
  if (kind === "reply") return trace.reply ?? undefined;
  const recordId = span.attributes["tool.record_id"];
  const call = trace.toolCalls.find((c) => c.recordId === recordId);
  if (!call) return undefined;
  const args = JSON.stringify(call.args, null, 2);
  return call.output === null ? args : `${args}\n\n${call.output}`;
}
