import type { ScheduleId } from "@june/contracts/ids";
import { type Run, runSchema, type Schedule } from "@june/contracts/schedules";
import type { Message } from "@june/contracts/threads";
import type { Collection } from "./collection.ts";
import { fireOutcome } from "./fire.ts";
import { iso } from "./schedule-records.ts";

export interface RunnerDeps {
  readonly now: () => number;
  readonly wait: (ms: number) => Promise<void>;
  readonly random: () => number;
  readonly nextId: (kind: string) => string;
  readonly onRun?: (run?: Run) => void;
  /** Posts what a Run has to say into a Session, if the Session is there. */
  readonly deliver: (
    sessionId: string,
    runId: string,
    message: Pick<Message, "kind" | "content">,
  ) => void;
}

/** Fires a Schedule at once, as a Run that ends some time later. */
export function createRunner(
  schedules: Collection<Schedule>,
  runs: Collection<Run>,
  { now, wait, random, nextId, deliver }: RunnerDeps,
) {
  let fired: ReadonlyMap<string, number> = new Map();

  /** Ends a Run as the prototype's simulated job does. */
  const settle = async (run: Run, schedule: Schedule, attempt: number) => {
    await wait(600 + random() * 1400);
    const { status, error, kind, message } = fireOutcome(schedule, attempt, random);
    // Posted first, as June's worker does, so that `job_changed` finds the message there.
    if (schedule.sessionId) deliver(schedule.sessionId, run.id, { kind, content: message });
    runs.replace({ ...run, status, error, finishedAt: iso(now()) });
  };

  return (id: ScheduleId): void => {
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
  };
}
