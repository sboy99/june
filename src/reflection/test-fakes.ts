import type { IReflectionRunRepository, ReflectionRun, ReflectionRunOutcome } from "@june/core";

/** Minimal in-test Reflection run repository (modules may not import `@june/store`). */
export class FakeRuns implements IReflectionRunRepository {
  rows: ReflectionRun[] = [];
  public async start(run: ReflectionRun): Promise<boolean> {
    if (this.rows.some((r) => r.userId === run.userId && r.key === run.key)) return false;
    this.rows = [...this.rows, run];
    return true;
  }
  public async findByKey(userId: string, key: string) {
    return this.rows.find((r) => r.userId === userId && r.key === key) ?? null;
  }
  public async findById(userId: string, id: string) {
    return this.rows.find((r) => r.userId === userId && r.id === id) ?? null;
  }
  public async listByUser(userId: string) {
    return this.rows.filter((r) => r.userId === userId).toReversed();
  }
  public async finish(userId: string, id: string, outcome: ReflectionRunOutcome): Promise<boolean> {
    const found = this.rows.find(
      (r) => r.userId === userId && r.id === id && r.status === "running",
    );
    if (!found) return false;
    this.rows = this.rows.map((r) => (r === found ? { ...r, ...outcome } : r));
    return true;
  }
}
