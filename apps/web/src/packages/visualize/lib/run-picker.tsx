import type { TraceId } from "@june/contracts/ids";
import type { TracedRun } from "@june/contracts/traces";
import { useId } from "react";
import { focusRing } from "../../ui/index.ts";
import { timeOf } from "./format.ts";

const PROMPT_CHARS = 40;

type RunPickerProps = {
  /** Newest first. */
  readonly runs: readonly TracedRun[];
  readonly picked: TracedRun;
  readonly onPick: (traceId: TraceId) => void;
};

export function RunPicker({ runs, picked, onPick }: RunPickerProps) {
  const id = useId();
  return (
    <span className="ml-auto flex min-w-0 items-center gap-2">
      <label htmlFor={id} className="text-small text-muted">
        Run
      </label>
      <select
        id={id}
        value={picked.id}
        onChange={(event) => {
          const run = runs.find(({ id }) => id === event.target.value);
          if (run) onPick(run.id);
        }}
        className={`h-control w-inspector min-w-0 rounded-md border border-border bg-bg px-2p5 text-text ${focusRing}`}
      >
        {runs.map((run) => (
          <option key={run.id} value={run.id}>
            {timeOf(run.startedAt)} · {run.prompt.slice(0, PROMPT_CHARS)}
          </option>
        ))}
      </select>
    </span>
  );
}
