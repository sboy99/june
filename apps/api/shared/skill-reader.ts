import { existsSync } from "node:fs";
import { join } from "node:path";

import type { ISkillStore, SkillFiles } from "@june/core";

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SHA = /^[0-9a-f]{40}$/;

const segment = (kind: string, value: string): string => {
  if (!SEGMENT.test(value) || value.includes("..")) throw new Error(`invalid skill ${kind}`);
  return value;
};

/**
 * Reads Skill files from the skills git repo and never writes it: only `ls-tree` and `show` run.
 * The api cannot import `@june/skills` (the writer), so it holds this reader instead.
 */
export class GitSkillReader implements Pick<ISkillStore, "read"> {
  constructor(private readonly root: string) {}

  public async read(userId: string, name: string, sha?: string): Promise<SkillFiles | null> {
    const relDir = `${segment("user", userId)}/${segment("name", name)}`;
    if (sha !== undefined && !SHA.test(sha)) throw new Error("invalid commit sha");
    if (!existsSync(join(this.root, ".git"))) return null;
    const ref = sha ?? "HEAD";
    const listed = await this.git("ls-tree", "-r", "--name-only", "-z", ref, "--", `${relDir}/`);
    const paths = (listed ?? "").split("\0").filter((p) => p !== "");
    if (paths.length === 0) return null;
    const entries = await Promise.all(
      paths.map(
        async (p) =>
          [p.slice(relDir.length + 1), (await this.git("show", `${ref}:${p}`)) ?? ""] as const,
      ),
    );
    return Object.fromEntries(entries);
  }

  private async git(...args: string[]): Promise<string | null> {
    const proc = Bun.spawn(["git", "-C", this.root, ...args], { stdout: "pipe", stderr: "pipe" });
    const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    return code === 0 ? out : null;
  }
}
