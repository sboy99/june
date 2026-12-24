import { argsText, askedOf } from "./asks.ts";
import type { ShownCall } from "./live-calls.ts";
import { rowClass } from "./row.tsx";
import type { Step } from "./rows.ts";

export type TraceStepRef = { readonly traceId: string; readonly callId: string };

const MS_PER_SECOND = 1000;

const marks = {
  running: { glyph: "…", color: "text-accent" },
  ran: { glyph: "✓", color: "text-green" },
  failed: { glyph: "✕", color: "text-red" },
  skipped: { glyph: "–", color: "text-muted" },
} as const;

function markOf({ ok, verdict, running }: ShownCall) {
  if (running) return marks.running;
  if (ok === true) return marks.ran;
  return ok === false || verdict === "deny" ? marks.failed : marks.skipped;
}

/** How an ask was answered. One June gave up waiting on was left. */
function askMarkOf({ answer, ok }: ShownCall) {
  const approved = answer ? answer === "approve" : ok !== null;
  if (!approved) return { glyph: "–", color: "text-muted", outcome: "left it" };
  const mark = ok === false && answer ? marks.failed : marks.ran;
  return { ...mark, outcome: "approved" };
}

/** What a row says of its call: a tool that ran, or an ask and how it was answered. */
function lineOf(call: ShownCall) {
  if (call.verdict !== "ask") {
    return { ...markOf(call), kind: "tool", name: call.tool, detail: argsText(call.args) };
  }
  const { verb, target } = askedOf(call);
  const { glyph, color, outcome } = askMarkOf(call);
  return { glyph, color, kind: "ask", name: `${verb.toLowerCase()} ${target}`, detail: outcome };
}

type ToolRowProps = {
  readonly call: ShownCall;
  readonly onOpen: () => void;
};

function ToolRow({ call, onOpen }: ToolRowProps) {
  const { glyph, color, kind, name, detail } = lineOf(call);
  return (
    <button
      type="button"
      title="Open in Visualize"
      onClick={onOpen}
      className={`${rowClass} w-full cursor-pointer border-border-variant px-4 py-1p5 text-left font-mono text-mono text-muted hover:border-border focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent max-phone:flex-nowrap`}
    >
      <span className={`w-label-col shrink-0 max-phone:w-auto ${color}`}>
        {glyph} {kind}
      </span>
      <span className="min-w-0 flex-1 wrap-anywhere">
        {name}
        {detail ? <span> {detail}</span> : null}
      </span>
      {call.durationMs === undefined ? null : (
        <span className="shrink-0 max-phone:hidden">
          {(call.durationMs / MS_PER_SECOND).toFixed(1)}s
        </span>
      )}
    </button>
  );
}

type ToolGroupProps = {
  readonly steps: readonly Step[];
  readonly onOpenTraceStep: ((traceStep: TraceStepRef) => void) | undefined;
};

export function ToolGroup({ steps, onOpenTraceStep }: ToolGroupProps) {
  return (
    <ul aria-label="Tool calls" className="flex flex-col gap-1p5">
      {steps.map(({ traceId, call }) => (
        <li key={call.callId}>
          <ToolRow call={call} onOpen={() => onOpenTraceStep?.({ traceId, callId: call.callId })} />
        </li>
      ))}
    </ul>
  );
}
