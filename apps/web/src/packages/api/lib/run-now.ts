import type { ScheduleId } from "@june/contracts/ids";
import { type Run, runSchema } from "@june/contracts/schedules";
import type { Collection } from "./collection.ts";
import { fireOutcome } from "./fire.ts";
import { iso, type ScheduleRecord } from "./schedule-records.ts";

export interface RunnerDeps {
  readonly now: () => number;
  readonly wait: (ms: number) => Promise<void>;
  readonly random: () => number;
  readonly nextId: (kind: string) => string;
  readonly onRun?: (run?: Run) => void;
  /** Posts a Run's result into a Session, if the Session is there. */
  readonly deliver: (sessionId: string, runId: string, content: string) => void;
}

/** Fires a Schedule at once, as a Run that ends some time later. */
export function createRunner(
  schedules: Collection<ScheduleRecord>,
  runs: Collection<Run>,
  { now, wait, random, nextId, deliver }: RunnerDeps,
) {
  let fired: ReadonlyMap<string, number> = new Map();

  /** Ends a Run as the prototype's simulated job does. */
  const settle = async (run: Run, schedule: ScheduleRecord, attempt: number) => {
    await wait(600 + random() * 1400);
    const { error, message } = fireOutcome(schedule.prompt, attempt, random);
    runs.replace({
      ...run,
      status: error ? "failed" : "succeeded",
      error,
      finishedAt: iso(now()),
    });
    if (schedule.originSessionId) deliver(schedule.originSessionId, run.id, message);
  };

  return (id: ScheduleId): Run => {
    const schedule = schedules.get(id);
    const attempt = (fired.get(id) ?? 0) + 1;
    fired = new Map([...fired, [id, attempt]]);
    const runId = nextId("run");
    const run = runSchema.parse({
      id: runId,
      scheduleId: id,
      sessionId: `${runId}-session`,
      fireTime: iso(now()),
      status: "running",
      error: null,
      startedAt: iso(now()),
      finishedAt: null,
    });
    runs.add(run);
    settle(run, schedule, attempt).catch((cause: unknown) => {
      runs.replace({ ...run, status: "failed", error: String(cause), finishedAt: iso(now()) });
    });
    return run;
  };
}
