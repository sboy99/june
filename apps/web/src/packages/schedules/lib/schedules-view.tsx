import type { SessionId } from "@june/contracts/ids";
import type { Schedule } from "@june/contracts/schedules";
import { Button } from "../../ui/index.ts";
import { LoadFailed } from "./load-failed.tsx";
import { note } from "./recipes.ts";
import { RunLog } from "./run-log.tsx";
import { ScheduleForm } from "./schedule-form.tsx";
import { ScheduleRow } from "./schedule-row.tsx";
import { useForm } from "./use-form.ts";
import { useSchedules, useThreadTitle } from "./use-schedules.ts";

type ScheduleListProps = {
  readonly schedules: readonly Schedule[];
  readonly onEdit: (opener: HTMLElement, schedule: Schedule) => void;
};

function ScheduleList({ schedules, onEdit }: ScheduleListProps) {
  const titleOf = useThreadTitle();
  if (schedules.length === 0) {
    return <p className={note}>No schedules. June only works when asked.</p>;
  }
  return (
    <ul aria-label="Schedules" className="rounded-lg border border-border bg-panel">
      {schedules.map((schedule) => (
        <ScheduleRow
          key={schedule.id}
          schedule={schedule}
          threadTitle={titleOf(schedule.sessionId)}
          onEdit={(opener) => onEdit(opener, schedule)}
        />
      ))}
    </ul>
  );
}

export type SchedulesViewProps = {
  /** Where a new Schedule delivers unless another thread is picked: the open one. */
  readonly threadId?: SessionId | undefined;
  /** A message to schedule: the view opens its form on it. */
  readonly prefill?: string | undefined;
  /** The form holds the message now. */
  readonly onPrefillTaken?: () => void;
};

/** Every Schedule, the form that writes one, and how the recent Runs went. */
export function SchedulesView({ threadId, prefill, onPrefillTaken }: SchedulesViewProps) {
  const form = useForm(prefill, onPrefillTaken);
  const { data: schedules, isError, refetch } = useSchedules();
  const active = schedules?.filter((schedule) => schedule.status === "active").length;
  return (
    <section
      aria-label="Schedules"
      className="mx-auto flex w-full max-w-chat-max flex-col gap-3 px-8 py-6 max-phone:px-3"
    >
      <div className="flex flex-wrap items-baseline gap-3">
        <h1 className="text-strong">Schedules</h1>
        {schedules ? <p className={note}>{active} active · missed runs are skipped</p> : null}
        <span className="ml-auto">
          <Button variant="primary" onClick={(event) => form.show(event.currentTarget)}>
            New schedule
          </Button>
        </span>
      </div>
      <p role="status" className={note}>
        {form.said}
      </p>
      {form.open ? (
        <ScheduleForm
          {...form.open}
          key={form.open.key}
          threadId={threadId}
          onSaved={form.saved}
          onClose={form.close}
        />
      ) : null}
      {schedules ? (
        <>
          <ScheduleList
            schedules={schedules}
            onEdit={(opener, schedule) => form.show(opener, { schedule })}
          />
          <RunLog schedules={schedules} />
        </>
      ) : null}
      {!schedules && isError ? (
        <LoadFailed
          message="Schedules didn't load. Retry to read them."
          onRetry={() => void refetch()}
        />
      ) : null}
      {!schedules && !isError ? <p className={note}>Reading schedules.</p> : null}
    </section>
  );
}
