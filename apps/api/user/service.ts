import type { UserDataExport, UserDeleteReport } from "@june/core";

export interface UserDeps {
  /** The single configured user (`JUNE_USER_ID`): the only one these routes act on. */
  readonly userId: string;
  readonly userData: {
    export(userId: string): Promise<UserDataExport>;
    delete(userId: string): Promise<UserDeleteReport>;
  };
}

/** What a delete tells the caller: per-source counts. The tombstone stays server side. */
export interface DeleteResult {
  readonly counts: Readonly<Record<string, number>>;
  readonly auditRowsTombstoned: number;
}

export const exportUser = (deps: UserDeps): Promise<UserDataExport> =>
  deps.userData.export(deps.userId);

/** Deletes only when `confirmation` is the user's own id; otherwise returns "unconfirmed" and touches nothing. */
export async function deleteUser(
  deps: UserDeps,
  confirmation: string | undefined,
): Promise<DeleteResult | "unconfirmed"> {
  if (confirmation !== deps.userId) return "unconfirmed";
  const { counts, auditRowsTombstoned } = await deps.userData.delete(deps.userId);
  return { counts, auditRowsTombstoned };
}
