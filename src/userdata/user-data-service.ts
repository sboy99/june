import { canonicalJson, sha256Hex, USER_DELETED_ACTION } from "@june/core";
import type {
  IAuditLog,
  IAuditTombstoner,
  IClock,
  IIdGenerator,
  IUnitOfWork,
  IUserDataSource,
  UserDataExport,
  UserDeleteReport,
} from "@june/core";

const DELETE_SESSION_ID = "user-delete";

export interface UserDataServiceDeps {
  /** Delete order is the given order: the composition root lists them in foreign-key order. */
  readonly sources: readonly IUserDataSource[];
  readonly unitOfWork: IUnitOfWork;
  readonly tombstoner: IAuditTombstoner;
  readonly audit: IAuditLog;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
}

/** Exports and deletes everything held for one user (ADR-0010). */
export class UserDataService {
  constructor(private readonly deps: UserDataServiceDeps) {
    const names = deps.sources.map((source) => source.name);
    const duplicate = names.find((name, index) => names.indexOf(name) !== index);
    if (duplicate) throw new Error(`duplicate user data source: ${duplicate}`);
  }

  /** One JSON-ready object, one key per source. Embeddings are not in it. */
  public async export(userId: string): Promise<UserDataExport> {
    const entries = await Promise.all(
      this.deps.sources.map(async (source) => [source.name, await source.export(userId)] as const),
    );
    return {
      userId,
      exportedAt: this.deps.clock.now().toISOString(),
      sources: Object.fromEntries(entries),
    };
  }

  /**
   * Deletes every source in one unit of work, then tombstones the user's audit rows and writes
   * one `user.deleted` row. A failing source undoes the whole delete.
   */
  public async delete(userId: string): Promise<UserDeleteReport> {
    return this.deps.unitOfWork.run(async () => {
      const counts: Record<string, number> = {};
      for (const source of this.deps.sources) counts[source.name] = await source.delete(userId);
      const { tombstone, rows } = await this.deps.tombstoner.tombstoneUser(userId);
      await this.deps.audit.append({
        envelope: {
          userId: tombstone,
          sessionId: DELETE_SESSION_ID,
          traceId: this.deps.ids.nextTraceId(),
          principal: "user",
        },
        action: USER_DELETED_ACTION,
        payloadHash: await sha256Hex(canonicalJson({ counts, auditRowsTombstoned: rows })),
        occurredAt: this.deps.clock.now().toISOString(),
      });
      return { counts, auditRowsTombstoned: rows, tombstone };
    });
  }
}
