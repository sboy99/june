import type { traceStepSchema } from "@june/contracts/traces";
import {
  JOB_SPAN_PREFIX,
  type OpenSpanData,
  SPAN_ATTRIBUTE,
  SPAN_NAME,
  type SpanData,
  type StoredTrace,
  TOOL_SPAN_PREFIX,
} from "@june/core";
import type { z } from "zod";

import { llmOutputs } from "./llm-output.ts";
import { argsText, storedCall } from "./stored-call.ts";

export type TraceStep = z.input<typeof traceStepSchema>;
/** An ended span, or one still open. */
export type TraceSpan = SpanData | OpenSpanData;
type Kind = TraceStep["kind"];

/** The kind of each span name; docs/architecture.md holds the same table. */
const KINDS: Readonly<Record<string, Kind>> = {
  [SPAN_NAME.gate1]: "input",
  [SPAN_NAME.chat]: "llm",
  [SPAN_NAME.toolsLoad]: "tool",
  [SPAN_NAME.toolRefused]: "tool",
  [SPAN_NAME.extractApply]: "state",
  [SPAN_NAME.reply]: "reply",
};

/** A `tool.<name>` span ran a tool, except `tool.retry`, one more attempt inside that span. */
function kindOf(name: string): Kind {
  const listed = KINDS[name];
  if (listed) return listed;
  if (name.startsWith(TOOL_SPAN_PREFIX) && name !== SPAN_NAME.toolRetry) return "tool";
  if (name.startsWith(JOB_SPAN_PREFIX) || name === SPAN_NAME.reflectionRun) return "job";
  return "context";
}

/** Attributes shown under the inspector's own row keys; any other keeps its attribute name. */
const ROW_KEYS: Readonly<Record<string, string>> = {
  [SPAN_ATTRIBUTE.model]: "model",
  [SPAN_ATTRIBUTE.inputTokens]: "tokens in",
  [SPAN_ATTRIBUTE.outputTokens]: "tokens out",
  [SPAN_ATTRIBUTE.finishReason]: "stop reason",
  [SPAN_ATTRIBUTE.loopStopReason]: "stop reason",
  [SPAN_ATTRIBUTE.gate1Verdict]: "gate 1",
  [SPAN_ATTRIBUTE.gate2Verdict]: "gate 2",
  [SPAN_ATTRIBUTE.gate3Verdict]: "gate 3",
  [SPAN_ATTRIBUTE.gate4Verdict]: "gate 4",
  [SPAN_ATTRIBUTE.approvalDecision]: "approval",
  [SPAN_ATTRIBUTE.stepToolCalls]: "tool calls",
};

/** Attributes that only join a span to stored data; they are not shown. */
const JOIN_ATTRIBUTES: ReadonlySet<string> = new Set([
  SPAN_ATTRIBUTE.toolCallId,
  SPAN_ATTRIBUTE.toolRecordId,
]);

/**
 * One step per span, ended or open, in start order (a parent before a child that started in the same
 * millisecond); `startMs` counts from the trace's earliest span.
 */
export function toTraceSteps(trace: StoredTrace, open: readonly OpenSpanData[] = []): TraceStep[] {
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
    "endTimeMs" in span
      ? toTraceStep(span, origin, trace, outputs)
      : toRunningTraceStep(span, origin),
  );
}

/** A step not yet ended says nothing of how it went. */
function toRunningTraceStep(span: OpenSpanData, originMs: number): TraceStep {
  return {
    ...identityOf(span),
    startMs: span.startTimeMs - originMs,
    durationMs: 0,
    status: "running",
    rows: [],
  };
}

function identityOf(span: TraceSpan, calls: StoredTrace["toolCalls"] = []) {
  const { spanId, name, attributes } = span;
  const callId = attributes[SPAN_ATTRIBUTE.toolCallId];
  return {
    id: spanId,
    name: titleOf(span, calls),
    kind: kindOf(name),
    ...(typeof callId === "string" && callId !== "" ? { callId } : {}),
  };
}

/** A refused call is titled by the tool it asked for, as the stored call names it. */
function titleOf(span: TraceSpan, calls: StoredTrace["toolCalls"]): string {
  if (span.name !== SPAN_NAME.toolRefused) return span.name;
  const toolName = storedCall(span, calls)?.toolName ?? span.attributes[SPAN_ATTRIBUTE.toolName];
  return `${TOOL_SPAN_PREFIX}${String(toolName)}`;
}

function toTraceStep(
  span: SpanData,
  originMs: number,
  trace: StoredTrace,
  outputs: ReadonlyMap<string, string>,
): TraceStep {
  const identity = identityOf(span, trace.toolCalls);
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

function statusOf({ attributes, status }: SpanData): TraceStep["status"] {
  const denied =
    attributes[SPAN_ATTRIBUTE.approvalDecision] === "denied" ||
    Object.entries(attributes).some(
      ([key, value]) => /^gate\d\.verdict$/.test(key) && value === "deny",
    );
  if (denied) return "denied";
  return status.code === "error" ? "fail" : "ok";
}

function rowsOf({ attributes }: SpanData, kind: Kind, durationMs: number): TraceStep["rows"] {
  const rows = Object.entries(attributes)
    .filter(([key]) => !JOIN_ATTRIBUTES.has(key))
    .map(([key, value]) => ({ key: ROW_KEYS[key] ?? key, value: String(value) }));
  return kind === "llm" || kind === "tool"
    ? [...rows, { key: "latency", value: `${durationMs} ms` }]
    : rows;
}

/** The stored (redacted, capped) text the step is about; spans themselves hold none. */
function codeOf(span: SpanData, kind: Kind, trace: StoredTrace): string | undefined {
  // Nothing is stored of an input Gate 1 blocked.
  if (kind === "input") return trace.prompt || undefined;
  if (kind === "reply") return trace.reply ?? undefined;
  const call = storedCall(span, trace.toolCalls);
  if (!call) return undefined;
  return call.output === null ? argsText(call) : `${argsText(call)}\n\n${call.output}`;
}
