import type { IUserDataSource } from "@june/core";

import { listUserFiles, removeUserDirectory } from "./user-directory.ts";

/**
 * The files a user's Sessions left in their Sandbox workspaces, `<JUNE_WORKSPACE_ROOT>/<user>/<session>/`.
 * They sit on the host, outside `june.db`, so this source claims no table. The export lists the file
 * paths only (workspaces can be large); delete removes the whole directory.
 */
export class WorkspaceSource implements IUserDataSource {
  readonly name = "workspaces";
  readonly tables: readonly string[] = [];

  constructor(private readonly workspaceRoot: string) {}

  public async export(userId: string): Promise<{ workspace_files: string[] }> {
    return { workspace_files: await listUserFiles(this.workspaceRoot, userId) };
  }

  public delete(userId: string): Promise<number> {
    return removeUserDirectory(this.workspaceRoot, userId);
  }
}
