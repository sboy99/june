import type { Sweep } from "./build-sweeps.ts";
import { logCount } from "./worker-log.ts";
import type { Worker } from "./worker-types.ts";

export const RUNNER_LOCK = "job-runner";
const POLL_MS = 2_000;

/** Polls until `isStopping`: beats, runs the due sweeps, drains the job queue and renews the runner lock. */
export async function pollLoop(
  worker: Worker,
  sweeps: readonly Sweep[],
  isStopping: () => boolean,
  beat: () => Promise<void>,
): Promise<void> {
  const { runner, lock } = worker;
  while (!isStopping()) {
    await beat();
    for (const sweep of sweeps) await sweep();
    logCount("worker ran jobs:", await runner.drain());
    await lock.tryAcquire(RUNNER_LOCK);
    await Bun.sleep(POLL_MS);
  }
}
