import type {
  IRunRepository,
  IScheduleRepository,
  Run,
  RunOutcome,
  Schedule,
  ScheduleStatus,
} from "@june/core";

/** In-memory fake of the Schedule repository, for unit tests and hard Evals. */
export class InMemoryScheduleRepository implements IScheduleRepository {
  private records: readonly Schedule[] = [];

  public async insert(schedule: Schedule): Promise<void> {
    this.records = [...this.records, schedule];
  }

  public async findById(userId: string, id: string): Promise<Schedule | null> {
    return this.records.find((s) => s.id === id && s.userId === userId) ?? null;
  }

  public async listByUser(userId: string): Promise<readonly Schedule[]> {
    return this.records
      .filter((s) => s.userId === userId)
      .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  public async insertIfUnderLimit(schedule: Schedule, maxActive: number): Promise<boolean> {
    const active = this.records.filter(
      (s) => s.userId === schedule.userId && s.status === "active",
    ).length;
    if (active >= maxActive) return false;
    this.records = [...this.records, schedule];
    return true;
  }

  public async delete(userId: string, id: string): Promise<boolean> {
    const found = this.records.some((s) => s.id === id && s.userId === userId);
    this.records = this.records.filter((s) => !(s.id === id && s.userId === userId));
    return found;
  }

  public async setStatus(
    userId: string,
    id: string,
    status: ScheduleStatus,
    nextRunAt?: string,
  ): Promise<boolean> {
    const found = this.records.some((s) => s.id === id && s.userId === userId);
    this.records = this.records.map((s) =>
      s.id === id && s.userId === userId
        ? { ...s, status, nextRunAt: nextRunAt ?? s.nextRunAt }
        : s,
    );
    return found;
  }

  public async listDue(now: string): Promise<readonly Schedule[]> {
    return this.records.filter((s) => s.status === "active" && s.nextRunAt <= now);
  }
}

/** In-memory fake of the Run repository, for unit tests and hard Evals. */
export class InMemoryRunRepository implements IRunRepository {
  private records: readonly Run[] = [];

  public async insert(run: Run): Promise<void> {
    this.records = [...this.records, run];
  }

  public async findById(userId: string, id: string): Promise<Run | null> {
    return this.records.find((r) => r.id === id && r.userId === userId) ?? null;
  }

  public async listByUser(userId: string, scheduleId?: string): Promise<readonly Run[]> {
    return this.records
      .filter(
        (r) => r.userId === userId && (scheduleId === undefined || r.scheduleId === scheduleId),
      )
      .toReversed()
      .toSorted((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  public async finish(userId: string, id: string, outcome: RunOutcome): Promise<boolean> {
    const target = this.records.find((r) => r.id === id && r.userId === userId);
    if (!target || target.status !== "running") return false;
    this.records = this.records.map((r) => (r === target ? { ...r, ...outcome } : r));
    return true;
  }
}
