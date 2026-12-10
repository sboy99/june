import type { IRunRepository, Run, RunStatus } from "@june/core";

export interface RunsDeps {
  readonly runs: IRunRepository;
  /** The single configured user (`JUNE_USER_ID`). */
  readonly userId: string;
}

/** What the viewer shows for one Run. */
export interface RunView {
  readonly id: string;
  readonly scheduleId: string;
  readonly sessionId: string;
  readonly fireTime: string;
  readonly status: RunStatus;
  readonly error: string | null;
  readonly startedAt: string;
  readonly finishedAt: string | null;
}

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
  public constructor(private readonly deps: RunsDeps) {}

  /** Runs of the configured user, newest first, optionally of one Schedule (a deleted Schedule's Runs stay listed). */
  public async listRuns(scheduleId?: string): Promise<readonly RunView[]> {
    return (await this.deps.runs.listByUser(this.deps.userId, scheduleId)).map(toView);
  }
}
