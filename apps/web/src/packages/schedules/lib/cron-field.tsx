import { nextFireAfter } from "@june/contracts/cron";
import { useId } from "react";
import { describeCron } from "../../api/describe-cron.ts";
import { pill } from "../../ui/index.ts";
import { field, note } from "./recipes.ts";
import { dayAndTimeOf } from "./when.ts";

const PRESETS = [
  ["*/15 * * * *", "Every 15m"],
  ["0 * * * *", "Hourly"],
  ["0 */2 * * *", "Every 2h"],
  ["0 7 * * *", "Daily 07:00"],
  ["0 18 * * 1-5", "Weekdays 18:00"],
] as const;

const RUNS_PREVIEWED = 3;

function nextRuns(cron: string, zone: string, after: number): readonly number[] {
  let runs: readonly number[] = [];
  let at = nextFireAfter(cron, zone, after);
  while (at !== null && runs.length < RUNS_PREVIEWED) {
    runs = [...runs, at];
    at = nextFireAfter(cron, zone, at);
  }
  return runs;
}

type PreviewProps = {
  readonly cron: string;
  readonly zone: string;
  readonly now: number;
};

function Preview({ cron, zone, now }: PreviewProps) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 font-mono text-mono">
      <p data-testid="cron-words">{describeCron(cron)}</p>
      <ol aria-label="Next three runs" className="flex flex-wrap gap-x-3 text-muted">
        {nextRuns(cron, zone, now).map((at) => (
          <li key={at}>{dayAndTimeOf(at)}</li>
        ))}
      </ol>
    </div>
  );
}

type CronFieldProps = PreviewProps & {
  /** Why it cannot be saved, or null. */
  readonly problem: string | null;
  readonly onChange: (cron: string) => void;
};

/** When a Schedule runs: the cron, its presets, and what it comes to. */
export function CronField({ cron, zone, now, problem, onChange }: CronFieldProps) {
  const id = useId();
  const said = `${id}-said`;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={note}>
        When (cron: minute hour day month weekday)
      </label>
      <input
        id={id}
        value={cron}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={problem !== null}
        aria-describedby={said}
        onChange={(event) => onChange(event.target.value)}
        className={`h-control font-mono text-mono ${field}`}
      />
      <fieldset className="flex flex-wrap gap-1">
        <legend className="sr-only">Presets</legend>
        {PRESETS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={value === cron}
            onClick={() => onChange(value)}
            className={pill}
          >
            {label}
          </button>
        ))}
      </fieldset>
      <div id={said} aria-live="polite">
        {problem === null ? (
          <Preview cron={cron} zone={zone} now={now} />
        ) : (
          <p className="text-small text-error-text">{problem}</p>
        )}
      </div>
    </div>
  );
}
