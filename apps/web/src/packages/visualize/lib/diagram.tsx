import type { TraceStep } from "@june/contracts/traces";
import { focusRing } from "../../ui/index.ts";
import { timing } from "./format.ts";
import { kindNames, toneOf } from "./looks.ts";

const GATE_KEY = /^gate [1-4]$/;

function Arrow() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 8" className="h-2 w-4 shrink-0 text-subtle">
      <path d="M0 4h14M11 1l3 3-3 3" fill="none" stroke="currentColor" />
    </svg>
  );
}

type CardProps = {
  readonly step: TraceStep;
  readonly selected: boolean;
  readonly onSelect: (step: TraceStep) => void;
};

const states: Readonly<Partial<Record<TraceStep["status"], string>>> = {
  pending: "opacity-45",
  running: "border-dashed",
};

function Card({ step, selected, onSelect }: CardProps) {
  const tone = toneOf(step);
  const gates = step.rows.filter(({ key }) => GATE_KEY.test(key));
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => onSelect(step)}
      className={`w-trace-card cursor-pointer rounded-lg border bg-bg px-2p5 py-2 text-left aria-pressed:ring-2 aria-pressed:ring-accent ${tone.border} ${states[step.status] ?? ""} ${focusRing}`}
    >
      <span className={`block text-label uppercase font-mono ${tone.text}`}>
        {kindNames[step.kind]}
      </span>
      <span className="block truncate text-strong">{step.name}</span>
      <span className="block text-mono font-mono text-muted">{timing(step)}</span>
      {gates.map(({ key, value }) => (
        <span key={key} className="block text-mono font-mono text-muted">
          {key} · {value}
        </span>
      ))}
    </button>
  );
}

type DiagramProps = {
  readonly steps: readonly TraceStep[];
  readonly selected: TraceStep;
  readonly onSelect: (step: TraceStep) => void;
};

/** The steps in order as cards, wrapping in rows, with an arrow into each but the first. */
export function Diagram({ steps, selected, onSelect }: DiagramProps) {
  return (
    <ol
      aria-label="Run steps"
      className="flex flex-wrap items-center gap-x-1p5 gap-y-3 rounded-lg border border-border-variant bg-diagram-bg p-4"
    >
      {steps.map((step, index) => (
        <li key={step.id} className="flex items-center gap-1p5">
          {index > 0 ? <Arrow /> : null}
          <Card step={step} selected={step.id === selected.id} onSelect={onSelect} />
        </li>
      ))}
    </ol>
  );
}
