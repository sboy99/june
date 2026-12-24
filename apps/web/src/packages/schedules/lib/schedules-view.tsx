import type { Schedule } from "@june/contracts/schedules";
import { LoadFailed } from "./load-failed.tsx";
import { RunLog } from "./run-log.tsx";
import { ScheduleRow } from "./schedule-row.tsx";
import { useSchedules, useThreadTitle } from "./use-schedules.ts";

const note = "text-small text-muted";

function ScheduleList({ schedules }: { readonly schedules: readonly Schedule[] }) {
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
        />
      ))}
    </ul>
  );
}

/** Every Schedule, and how its recent Runs went. */
export function SchedulesView() {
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
      </div>
      {schedules ? (
        <>
          <ScheduleList schedules={schedules} />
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
