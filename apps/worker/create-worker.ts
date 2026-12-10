import { InProcessEventBus } from "@june/events";
import { JobQueue, JobRunner, LeaseLock } from "@june/jobs";
import { Tracer } from "@june/obs";
import { SqliteAuditLog, SqliteJobStore, SqliteLockStore } from "@june/store";

import { buildHandlers } from "./build-handlers.ts";
import type { Worker, WorkerDeps } from "./worker-types.ts";

export function createWorker(deps: WorkerDeps): Worker {
  const { clock, ids } = deps;
  const tracer = new Tracer(deps.exporter, clock);
  const bus = new InProcessEventBus();
  const audit = new SqliteAuditLog(deps.db);
  const queue = new JobQueue(new SqliteJobStore(deps.db), { clock, ids, leaseMs: deps.jobLeaseMs });
  const lock = new LeaseLock(new SqliteLockStore(deps.db), ids.next(), {
    clock,
    leaseMs: deps.lockLeaseMs,
  });
  const { handlers, reindex, runs, reflection, feedback } = buildHandlers(deps, {
    tracer,
    bus,
    audit,
    queue,
    lock,
    clock,
    ids,
  });
  const runner = new JobRunner({
    queue,
    handlers,
    bus,
    audit,
    clock,
    ids,
    ...(deps.metrics ? { metrics: deps.metrics } : {}),
    ...(deps.onError ? { onError: deps.onError } : {}),
  });
  return {
    queue,
    runner,
    bus,
    lock,
    ...(deps.skills ? { skills: deps.skills } : {}),
    ...(reindex ? { reindex } : {}),
    ...(runs ? { scheduler: runs.scheduler } : {}),
    ...(reflection ? { reflection } : {}),
    ...(feedback ? { feedback } : {}),
  };
}
