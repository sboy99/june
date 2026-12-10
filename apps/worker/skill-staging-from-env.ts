import type { IClock, IIdGenerator } from "@june/core";
import { InProcessEventBus } from "@june/events";
import { type FileSpanExporter, Tracer } from "@june/obs";
import { type JuneDb, SqliteAuditLog } from "@june/store";

import { RunLoopFactory, type RunsDeps } from "./runs.ts";
import type { SkillStagingWiring } from "./skills.ts";
import type { WorkerModels } from "./worker-models.ts";

/**
 * What staging needs: the worker's own Unattended Loop (same `RunLoopFactory` as Runs), its Sandboxes and judge model,
 * the `scheduler` Policy for replay and the `user` Policy's Grant as the creator Grant of the mined Turns.
 */
export function skillStagingFromEnv(
  db: JuneDb,
  exporter: FileSpanExporter,
  { gateway, prompts }: WorkerModels,
  runs: RunsDeps,
  clock: IClock,
  ids: IIdGenerator,
): SkillStagingWiring {
  const unattendedPolicy = runs.policies.scheduler;
  const userPolicy = runs.policies.user;
  if (!unattendedPolicy || !userPolicy)
    throw new Error("Invalid policy: staging needs the scheduler and user policies");
  const loop = new RunLoopFactory(runs, {
    audit: new SqliteAuditLog(db),
    events: new InProcessEventBus(),
    tracer: new Tracer(exporter, clock),
    clock,
    ids,
  }).create();
  return {
    loop,
    sandboxes: runs.sandboxes,
    gateway,
    prompts,
    unattendedPolicy,
    creatorGrant: userPolicy.grant,
  };
}
