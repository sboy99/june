/** The worker's pulse, written each poll and read by `/readyz` (ADR-0005: the api and worker only share the database). */
export interface IWorkerHeartbeat {
  /** Records that `workerId` polled at `nowMs` (epoch ms). One row per worker, overwritten each poll. */
  beat(workerId: string, nowMs: number): Promise<void>;
  /** Epoch ms of the newest beat of any worker, or null if none ever beat. */
  latest(): Promise<number | null>;
}
