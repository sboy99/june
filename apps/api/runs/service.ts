import type { runSchema } from "@june/contracts/schedules";
import type { IRunRepository, Run, RunFilter } from "@june/core";
import type { z } from "zod";

export interface RunsDeps {
  readonly runs: IRunRepository;
  /** The single configured user (`JUNE_USER_ID`). */
  readonly userId: string;
}

/** What the viewer shows for one Run. */
export type RunView = Readonly<z.input<typeof runSchema>>;

const toView = ({
  id,
  scheduleId,
  sessionId,
  fireTime,
  status,
  error,
  startedAt,
  finishedAt,
}: Run): RunView => ({
  id,
  scheduleId,
  sessionId,
  fireTime,
  status,
  error,
  startedAt,
  finishedAt,
});

export class RunsService {
  constructor(private readonly deps: RunsDeps) {}

  /** Runs of the configured user, newest first; a deleted Schedule's Runs stay listed. */
  public async listRuns(filter: RunFilter = {}): Promise<readonly RunView[]> {
    return (await this.deps.runs.listByUser(this.deps.userId, filter)).map(toView);
  }
}
