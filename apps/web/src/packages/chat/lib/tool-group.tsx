import type { ToolCall } from "@june/contracts/threads";
import type { ShownCall } from "./live-calls.ts";
import { rowClass } from "./row.tsx";
import type { Step } from "./rows.ts";

export type StepRef = { readonly traceId: string; readonly callId: string };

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

const valueText = (value: unknown): string => {
  if (Array.isArray(value)) return value.map(valueText).join(", ");
  return typeof value === "string" ? value : JSON.stringify(value);
};

/** A call's arguments on one line. A lone argument needs no name. */
function argsText(args: ToolCall["args"]) {
  const entries = Object.entries(args);
  if (entries.length === 1) return valueText(entries[0]?.[1]);
  return entries.map(([name, value]) => `${name}: ${valueText(value)}`).join(" · ");
}

type ToolRowProps = {
  readonly call: ShownCall;
  readonly onOpen: () => void;
};

function ToolRow({ call, onOpen }: ToolRowProps) {
  const { glyph, color } = markOf(call);
  const args = argsText(call.args);
  return (
    <button
      type="button"
      title="Open in Visualize"
      onClick={onOpen}
      className={`${rowClass} w-full cursor-pointer border-border-variant px-4 py-1p5 text-left font-mono text-mono text-muted hover:border-border focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent max-phone:flex-nowrap`}
    >
      <span className={`w-label-col shrink-0 max-phone:w-auto ${color}`}>{glyph} tool</span>
      <span className="min-w-0 flex-1 wrap-anywhere">
        {call.tool}
        {args ? <span> {args}</span> : null}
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
  readonly onOpenStep: ((step: StepRef) => void) | undefined;
};

export function ToolGroup({ steps, onOpenStep }: ToolGroupProps) {
  return (
    <ul aria-label="Tool calls" className="flex flex-col gap-1p5">
      {steps.map(({ traceId, call }) => (
        <li key={call.callId}>
          <ToolRow call={call} onOpen={() => onOpenStep?.({ traceId, callId: call.callId })} />
        </li>
      ))}
    </ul>
  );
}
