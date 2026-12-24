import type { Run, Schedule } from "@june/contracts/schedules";
import { useState } from "react";
import { describeCron } from "../../api/cron.ts";
import { Button, Dot, type DotTone, Switch } from "../../ui/index.ts";
import { countdown } from "./countdown.ts";
import { DeleteDialog } from "./delete-dialog.tsx";
import { runLooks } from "./run-status.ts";
import { useSecond } from "./tick.ts";
import { useScheduleActions } from "./use-schedule-actions.ts";
import { useLastRun } from "./use-schedules.ts";

const row =
  "flex flex-wrap items-center gap-3 border-b border-border-variant px-3 py-1p5 last:border-b-0";
const column = "min-w-0 flex-1 basis-[calc(var(--space-8)*4)]";

const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

function toneOf({ status }: Schedule, last: Run | null | undefined): DotTone {
  if (status === "paused") return "off";
  return last ? runLooks[last.status].tone : "live";
}

function lastResult(last: Run | null | undefined): string {
  if (last === undefined) return "";
  return last ? `last ${runLooks[last.status].word}` : "no runs yet";
}

function NextRun({ at }: { readonly at: string }) {
  const now = useSecond();
  return (
    <>
      <span className="text-muted">next</span>{" "}
      <span role="timer">{countdown(Date.parse(at) - now)}</span>
    </>
  );
}

type ScheduleRowProps = {
  readonly schedule: Schedule;
  readonly threadTitle: string;
};

export function ScheduleRow({ schedule, threadTitle }: ScheduleRowProps) {
  const { name, prompt, cron, timezone, status, nextRunAt } = schedule;
  const last = useLastRun(schedule.id);
  const { setActive, remove, error } = useScheduleActions(schedule);
  const [confirming, setConfirming] = useState(false);
  // A cron read in another zone than this browser's says which.
  const zone = timezone === browserZone ? "" : ` (${timezone})`;
  return (
    <li className={row}>
      <Dot tone={toneOf(schedule, last)} />
      <div className={column}>
        <h2 className="truncate font-semibold">{name}</h2>
        <p className="break-words text-small text-muted">{prompt}</p>
      </div>
      <div className={column}>
        <p className="font-mono text-mono">{cron}</p>
        <p className="break-words text-small text-muted">
          {describeCron(cron)}
          {zone} → {threadTitle}
        </p>
      </div>
      <p className="w-[calc(var(--space-8)*3)] font-mono text-mono">
        {status === "active" ? (
          <NextRun at={nextRunAt} />
        ) : (
          <span className="text-muted">paused</span>
        )}
      </p>
      <p className="w-[calc(var(--space-8)*3)] text-small text-muted">{lastResult(last)}</p>
      <div className="ml-auto flex items-center gap-3">
        <Switch
          label={`${name} active`}
          checked={status === "active"}
          onCheckedChange={setActive}
        />
        <Button aria-label={`Delete ${name}`} onClick={() => setConfirming(true)}>
          Delete
        </Button>
      </div>
      <DeleteDialog name={name} open={confirming} onOpenChange={setConfirming} onDelete={remove} />
      {error ? (
        <p role="alert" className="basis-full text-small text-error-text">
          {error.message}
        </p>
      ) : null}
    </li>
  );
}
