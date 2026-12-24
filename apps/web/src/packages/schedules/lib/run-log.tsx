import type { ScheduleId } from "@june/contracts/ids";
import { type Run, runSchema, type Schedule } from "@june/contracts/schedules";
import { useState } from "react";
import { LoadFailed, pill } from "../../ui/index.ts";
import { note } from "./recipes.ts";
import { runLooks } from "./run-status.ts";
import { useRuns } from "./use-schedules.ts";
import { timeOf } from "./when.ts";

type Filter = "all" | Run["status"];

const { options: STATUSES } = runSchema.shape.status;
/** Every status a Run can have; the running ones are asked for last. */
const FILTERS: readonly Filter[] = [
  "all",
  ...STATUSES.filter((status) => status !== "running"),
  "running",
];

const row =
  "flex flex-wrap items-baseline gap-3 border-b border-border-variant px-3 py-1 font-mono text-mono last:border-b-0";
const fixed = "w-[calc(var(--space-8)*2)]";

const wordOf = (filter: Filter) => (filter === "all" ? "all" : runLooks[filter].word);

function duration({ startedAt, finishedAt }: Run): string {
  if (!finishedAt) return "…";
  return `${((Date.parse(finishedAt) - Date.parse(startedAt)) / 1000).toFixed(1)}s`;
}

type RunRowProps = {
  readonly run: Run;
  readonly name: string;
};

function RunRow({ run, name }: RunRowProps) {
  const { word, colour } = runLooks[run.status];
  return (
    <li className={row}>
      <span className="text-muted">{timeOf(run.startedAt)}</span>
      <span className="w-[calc(var(--space-8)*4)] truncate">{name}</span>
      <span className={`${fixed} ${colour}`}>{word}</span>
      <span className={`${fixed} text-muted`}>{duration(run)}</span>
      <span className="min-w-0 flex-1 break-words text-muted">{run.error}</span>
    </li>
  );
}

type FilterPillsProps = {
  readonly filter: Filter;
  readonly onChange: (filter: Filter) => void;
};

function FilterPills({ filter, onChange }: FilterPillsProps) {
  return (
    <fieldset className="flex flex-wrap gap-1">
      <legend className="sr-only">Status</legend>
      {FILTERS.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === filter}
          onClick={() => onChange(option)}
          className={pill}
        >
          {wordOf(option)}
        </button>
      ))}
    </fieldset>
  );
}

/** The latest Runs of every Schedule, a deleted one's too. */
export function RunLog({ schedules }: { readonly schedules: readonly Schedule[] }) {
  const [filter, setFilter] = useState<Filter>("all");
  const { data: runs, isError, refetch } = useRuns(filter === "all" ? undefined : filter);
  const names = new Map<ScheduleId, string>(schedules.map(({ id, name }) => [id, name]));
  return (
    <>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-strong">Recent runs</h2>
        <FilterPills filter={filter} onChange={setFilter} />
      </div>
      {runs && runs.length > 0 ? (
        <ul aria-label="Recent runs" className="rounded-lg border border-border bg-panel">
          {runs.map((run) => (
            <RunRow key={run.id} run={run} name={names.get(run.scheduleId) ?? "deleted"} />
          ))}
        </ul>
      ) : null}
      {runs?.length === 0 ? (
        <p className={note}>{filter === "all" ? "No runs yet." : `No ${wordOf(filter)} runs.`}</p>
      ) : null}
      {!runs && isError ? (
        <LoadFailed
          message="Runs didn't load. Retry to read them."
          onRetry={() => void refetch()}
        />
      ) : null}
      {!runs && !isError ? <p className={note}>Reading runs.</p> : null}
    </>
  );
}
