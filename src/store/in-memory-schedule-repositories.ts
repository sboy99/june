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

  async insert(schedule: Schedule): Promise<void> {
    this.records = [...this.records, schedule];
  }

  async findById(userId: string, id: string): Promise<Schedule | null> {
    return this.records.find((s) => s.id === id && s.userId === userId) ?? null;
  }

  async listByUser(userId: string): Promise<readonly Schedule[]> {
    return this.records
      .filter((s) => s.userId === userId)
      .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async countActive(userId: string): Promise<number> {
    return this.records.filter((s) => s.userId === userId && s.status === "active").length;
  }

  async delete(userId: string, id: string): Promise<boolean> {
    const found = this.records.some((s) => s.id === id && s.userId === userId);
    this.records = this.records.filter((s) => !(s.id === id && s.userId === userId));
    return found;
  }

  async setStatus(userId: string, id: string, status: ScheduleStatus): Promise<boolean> {
    const found = this.records.some((s) => s.id === id && s.userId === userId);
    this.records = this.records.map((s) => (s.id === id && s.userId === userId ? { ...s, status } : s));
    return found;
  }

  async listDue(now: string): Promise<readonly Schedule[]> {
    return this.records.filter((s) => s.status === "active" && s.nextRunAt <= now);
  }

  async advance(id: string, nextRunAt: string): Promise<boolean> {
    const found = this.records.some((s) => s.id === id);
    this.records = this.records.map((s) => (s.id === id ? { ...s, nextRunAt } : s));
    return found;
  }
}

/** In-memory fake of the Run repository, for unit tests and hard Evals. */
export class InMemoryRunRepository implements IRunRepository {
  private records: readonly Run[] = [];

  async insert(run: Run): Promise<void> {
    this.records = [...this.records, run];
  }

  async findById(userId: string, id: string): Promise<Run | null> {
    return this.records.find((r) => r.id === id && r.userId === userId) ?? null;
  }

  async listByUser(userId: string, scheduleId?: string): Promise<readonly Run[]> {
    return this.records
      .filter((r) => r.userId === userId && (scheduleId === undefined || r.scheduleId === scheduleId))
      .toReversed()
      .toSorted((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  async finish(userId: string, id: string, outcome: RunOutcome): Promise<boolean> {
    const target = this.records.find((r) => r.id === id && r.userId === userId);
    if (!target || target.status !== "running") return false;
    this.records = this.records.map((r) => (r === target ? { ...r, ...outcome } : r));
    return true;
  }
}
