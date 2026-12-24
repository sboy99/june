import { SchedulesView, type SchedulesViewProps } from "../packages/schedules/index.ts";
import { useActiveThread } from "../packages/threads/index.ts";

type SchedulesSlotProps = Pick<SchedulesViewProps, "prefill" | "onPrefillTaken">;

/** The Schedules view, delivering into the open thread unless told otherwise. */
export function SchedulesSlot(props: SchedulesSlotProps) {
  const { thread } = useActiveThread();
  return <SchedulesView {...props} threadId={thread?.id} />;
}
