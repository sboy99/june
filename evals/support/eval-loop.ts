import { createTestLoop, TEST_WINDOW } from "@app/api/shared/test-loop.ts";
import { loadToolsetConfig } from "@june/config";
import type { IAuditLog, IClock, IEmbedder, IIdGenerator, IModelGateway } from "@june/core";
import type { ActiveVersionCache } from "@june/memory";
import type { Tracer } from "@june/obs";
import {
  type JuneDb,
  SqliteApprovalRepository,
  SqliteJobStore,
  SqliteRunRepository,
  SqliteScheduleRepository,
  SqliteToolCallRepository,
} from "@june/store";
import type { SqliteSkillRepository } from "@june/store";

import type { EvalAppOptions } from "./eval-app-types.ts";

export interface EvalLoopDeps {
  readonly db: JuneDb;
  readonly options: EvalAppOptions;
  readonly gateway: IModelGateway;
  readonly audit: IAuditLog;
  readonly tracer: Tracer;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
  readonly skillRepository: SqliteSkillRepository;
  readonly queryEmbedder: IEmbedder;
  readonly versions: ActiveVersionCache;
}

/** The production Loop over the eval db, plus the Schedule and Run repositories it shares. */
export function buildEvalLoop(deps: EvalLoopDeps) {
  const { db, options, gateway, audit, tracer, clock, ids, skillRepository } = deps;
  const { sandbox, outputMaxChars, budgets, extraTools, policy, subagentPolicy } = options;
  const { prices, metrics, warn, window = TEST_WINDOW, memory = {} } = options;
  const schedules = new SqliteScheduleRepository(db);
  const runs = new SqliteRunRepository(db);
  const testLoop = createTestLoop({
    schedules,
    skillManage: { skills: skillRepository, jobs: new SqliteJobStore(db) },
    clock,
    ids,
    gateway,
    audit,
    tracer,
    toolCalls: new SqliteToolCallRepository(db),
    toolsets: {
      embedder: deps.queryEmbedder,
      versions: deps.versions,
      config: memory.toolsets ?? loadToolsetConfig({}),
    },
    ...(sandbox ? { sandbox } : {}),
    ...(outputMaxChars ? { outputMaxChars } : {}),
    approvalRepository: new SqliteApprovalRepository(db),
    ...(budgets ? { budgets } : {}),
    ...(extraTools ? { extraTools } : {}),
    ...(policy ? { policy } : {}),
    ...(subagentPolicy ? { subagentPolicy } : {}),
    ...(prices ? { prices } : {}),
    ...(metrics ? { metrics } : {}),
    ...(warn ? { warn } : {}),
    window,
  });
  return { testLoop, schedules, runs };
}
