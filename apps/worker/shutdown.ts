import type { Lifecycle } from "@june/lifecycle";

export interface WorkerShutdownDeps {
  /** Resolves when the poll loop has stopped; the running job finishes first. */
  readonly polling: () => Promise<void>;
  /** Hands back every claimed, unfinished job. */
  readonly queue: { releaseHeld(): Promise<void> };
  /** Hands back every lock the worker acquired: the runner lock, the scheduler tick and any held mid-run. */
  readonly releaseLocks: () => Promise<void>;
  readonly sandboxes: { disposeAll(): Promise<void> };
  readonly db: { checkpoint(): void; close(): void };
}

/**
 * The worker's shutdown order: stop polling (the old `stopping` flag), release job leases and every lock,
 * remove Sandbox containers (workspaces stay on disk), checkpoint the WAL, close june.db.
 */
export function registerWorkerShutdown(
  lifecycle: Lifecycle,
  { polling, queue, releaseLocks, sandboxes, db }: WorkerShutdownDeps,
): void {
  lifecycle.register("stop-polling", () => polling());
  lifecycle.register("release-job-leases", () => queue.releaseHeld());
  lifecycle.register("release-locks", releaseLocks);
  lifecycle.register("dispose-sandboxes", () => sandboxes.disposeAll());
  lifecycle.register("checkpoint-wal", () => db.checkpoint());
  lifecycle.register("close-db", () => db.close());
}
