import type { InFlight, Lifecycle } from "@june/lifecycle";

/** Running Turns get this long to finish before they are aborted (paused). */
export const TURN_GRACE_MS = 25_000;

export interface ApiShutdownDeps {
  /** The HTTP server; its `stop()` stops accepting new connections. */
  readonly server: { stop(): unknown };
  readonly inFlight: InFlight;
  readonly sandboxes: { disposeAll(): Promise<void> };
  readonly db: { checkpoint(): void; close(): void };
  readonly turnGraceMs?: number;
}

/**
 * The API's shutdown order: stop accepting, finish or pause running Turns, remove Sandbox containers
 * (workspaces stay on disk), checkpoint the WAL, close june.db. The API holds no job leases:
 * it only enqueues jobs, and the worker claims them.
 */
export function registerApiShutdown(
  lifecycle: Lifecycle,
  { server, inFlight, sandboxes, db, turnGraceMs = TURN_GRACE_MS }: ApiShutdownDeps,
): void {
  lifecycle.register("stop-accepting", () => void server.stop());
  lifecycle.register("finish-turns", () => inFlight.drain(turnGraceMs));
  lifecycle.register("dispose-sandboxes", () => sandboxes.disposeAll());
  lifecycle.register("checkpoint-wal", () => db.checkpoint());
  lifecycle.register("close-db", () => db.close());
}
