import type { SessionId } from "@june/contracts/ids";
import { useQuery } from "@tanstack/react-query";
import { queryKeys, useJuneClient } from "../../api/react.ts";
import { useJobHealth } from "../../schedules/status.ts";
import { jobRows } from "./jobs.tsx";
import { legRows } from "./legs.tsx";
import { Section } from "./section.tsx";
import { threatRows } from "./threat.tsx";

const NOTHING = { threat: null, legs: [] };

/** The thread's threat and legs: empty without a thread, undefined while they are read. */
function useThreadState(threadId: SessionId | undefined) {
  const client = useJuneClient();
  const { data, isError } = useQuery({
    queryKey: queryKeys.threads.state(threadId),
    queryFn: () => (threadId ? client.threads.state(threadId) : NOTHING),
  });
  return { state: data, isError };
}

type FieldReportProps = {
  /** The thread on screen; undefined when there is none. */
  readonly threadId: SessionId | undefined;
};

/** The threat and the route's legs in the open thread, and how the background jobs are doing. */
export function FieldReport({ threadId }: FieldReportProps) {
  const { state, isError } = useThreadState(threadId);
  const jobs = useJobHealth();
  const empty = isError ? "Didn't load. Reload to retry." : "Nothing yet.";
  return (
    <div className="flex flex-col gap-4 px-3 py-1 font-mono text-mono">
      <Section
        title="Threat"
        empty={empty}
        rows={state ? threatRows(state.threat) : isError ? [] : undefined}
      />
      <Section
        title="Legs"
        empty={empty}
        rows={state ? legRows(state.legs) : isError ? [] : undefined}
      />
      <Section title="Jobs" empty="No schedules." rows={jobs && jobRows(jobs)} />
    </div>
  );
}
