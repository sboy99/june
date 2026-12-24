import type {
  IAuditLog,
  IClock,
  IIdGenerator,
  IMemoryAdmin,
  IMemoryRepository,
  ISkillRepository,
  ISkillStore,
  IUserDataSource,
} from "@june/core";
import { MemoryUserDataSource } from "@june/memory";
import {
  conversationDataSource,
  inboundDataSource,
  jobDataSource,
  type JuneDb,
  learningDataSource,
  scheduleDataSource,
  skillDataSource,
  SqliteAuditTombstoner,
  SqliteUnitOfWork,
  toolCallDataSource,
  traceDataSource,
} from "@june/store";
import { SkillFilesSource, UserDataService, WorkspaceSource } from "@june/userdata";

const DELETE_SESSION_ID = "user-delete";

export interface UserDataDeps {
  readonly db: JuneDb;
  readonly audit: IAuditLog;
  /** Memory delete goes through its Forget path. */
  readonly admin: IMemoryAdmin;
  readonly memories: IMemoryRepository;
  readonly skills: ISkillRepository;
  /** Read only: the api never writes the skills repo. */
  readonly skillFiles: Pick<ISkillStore, "read">;
  readonly skillsDir: string;
  /** `<JUNE_WORKSPACE_ROOT>`: the Sandbox workspaces, one directory per user. */
  readonly workspaceRoot: string;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
}

/**
 * Every repository family's `IUserDataSource`, in delete order: foreign keys decide it, and the
 * spans go while the messages that say whose they are still exist. Memories go
 * first because forgetting writes audit rows that the tombstone step then covers; Sessions go last
 * because Tool calls, Approvals, Schedules and Runs point at them.
 */
export function createUserDataSources(deps: UserDataDeps): readonly IUserDataSource[] {
  const { db, admin, memories, skills, skillFiles, skillsDir, workspaceRoot, ids } = deps;
  return [
    new MemoryUserDataSource({
      admin,
      repo: memories,
      envelope: (userId) => ({
        userId,
        sessionId: DELETE_SESSION_ID,
        traceId: ids.nextTraceId(),
        principal: "user",
      }),
    }),
    traceDataSource(db),
    jobDataSource(db),
    toolCallDataSource(db),
    scheduleDataSource(db),
    learningDataSource(db),
    skillDataSource(db),
    new SkillFilesSource({ skillsDir, skills, files: skillFiles }),
    new WorkspaceSource(workspaceRoot),
    inboundDataSource(db),
    conversationDataSource(db),
  ];
}

/** The `UserDataService` the API serves `POST /user/export` and `DELETE /user` with. */
export function createUserData(deps: UserDataDeps): UserDataService {
  return new UserDataService({
    sources: createUserDataSources(deps),
    unitOfWork: new SqliteUnitOfWork(deps.db),
    tombstoner: new SqliteAuditTombstoner(deps.db),
    audit: deps.audit,
    clock: deps.clock,
    ids: deps.ids,
  });
}
