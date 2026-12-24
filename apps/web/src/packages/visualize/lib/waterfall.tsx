import type { TraceStep } from "@june/contracts/traces";
import { focusRing } from "../../ui/index.ts";
import { seconds, totalMs } from "./format.ts";
import { toneOf } from "./looks.ts";

/** The narrowest a bar is drawn, so that a step too short to see still shows. */
const MIN_BAR_PERCENT = 0.6;

/** A bar as percentages of the run: placed by its start, sized by its duration, kept on the track. */
function barStyle({ startMs, durationMs }: TraceStep, total: number) {
  const share = (ms: number) => (total > 0 ? (ms / total) * 100 : 0);
  const width = Math.max(share(durationMs), MIN_BAR_PERCENT);
  return { left: `${Math.min(share(startMs), 100 - width)}%`, width: `${width}%` };
}

type WaterfallProps = {
  readonly steps: readonly TraceStep[];
  readonly selected: TraceStep;
  readonly onSelect: (step: TraceStep) => void;
};

/** One row a step, on a time line shared by all. */
export function Waterfall({ steps, selected, onSelect }: WaterfallProps) {
  const total = totalMs(steps);
  return (
    <ol aria-label="Timeline" className="flex flex-col gap-0p5">
      {steps.map((step) => (
        <li key={step.id}>
          <button
            type="button"
            aria-pressed={step.id === selected.id}
            onClick={() => onSelect(step)}
            className={`group grid h-control w-full cursor-pointer grid-cols-[var(--size-trace-name)_minmax(0,1fr)_var(--size-label-col)] items-center gap-3 rounded-md px-2 text-left font-mono text-mono aria-pressed:bg-selection ${focusRing}`}
          >
            <span className="truncate">{step.name}</span>
            <span className="relative h-2">
              <span
                data-testid="bar"
                className={`absolute inset-y-0 rounded-sm ${toneOf(step).bar}`}
                style={barStyle(step, total)}
              />
            </span>
            <span className="text-right text-muted group-aria-pressed:text-text">
              {step.status === "pending" ? "–" : seconds(step.durationMs)}
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}
