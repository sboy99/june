import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { ISkillStore, SkillFiles } from "@june/core";

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SHA = /^[0-9a-f]{40}$/;
const COMMITTER = [
  "-c",
  "user.name=june",
  "-c",
  "user.email=june@localhost",
  "-c",
  "commit.gpgsign=false",
];

/** A user id or Skill name is one safe path segment: no separators, no `..`, no leading dot. */
function segment(kind: string, value: string): string {
  if (!SEGMENT.test(value) || value.includes("..")) throw new Error(`invalid skill ${kind}`);
  return value;
}

/** A file path is relative, stays inside the Skill directory and never touches `.git`. */
function filePath(path: string): string {
  const parts = path.split("/");
  if (parts.length === 0 || parts.some((p) => !SEGMENT.test(p) || p.includes("..")))
    throw new Error("invalid skill file path");
  return path;
}

/**
 * Skills as files in one git repo at `root` (`.june/skills`): `<user_id>/<name>/SKILL.md` and `tests/`.
 * One commit per Version; a rollback is a new commit. Only the worker builds one; the Sandbox never mounts `root`.
 */
export class GitSkillStore implements ISkillStore {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly root: string) {}

  public async commitVersion(userId: string, name: string, files: SkillFiles): Promise<string> {
    const relDir = this.relDir(userId, name);
    const entries = Object.entries(files).map(
      ([path, content]) => [filePath(path), content] as const,
    );
    return this.serial(async () => {
      await this.ensureRepo();
      await rm(join(this.root, relDir), { recursive: true, force: true });
      for (const [path, content] of entries) {
        const target = join(this.root, relDir, path);
        await mkdir(dirname(target), { recursive: true });
        await Bun.write(target, content);
      }
      return this.commit(relDir, `skill ${userId}/${name}: new version`);
    });
  }

  public async rollback(userId: string, name: string, sha: string): Promise<string> {
    const relDir = this.relDir(userId, name);
    if (!SHA.test(sha)) throw new Error("invalid commit sha");
    return this.serial(async () => {
      await this.ensureRepo();
      await rm(join(this.root, relDir), { recursive: true, force: true });
      await this.git("checkout", sha, "--", relDir);
      return this.commit(relDir, `skill ${userId}/${name}: roll back to ${sha.slice(0, 7)}`);
    });
  }

  public async read(userId: string, name: string, sha?: string): Promise<SkillFiles | null> {
    const relDir = this.relDir(userId, name);
    if (sha !== undefined && !SHA.test(sha)) throw new Error("invalid commit sha");
    return this.serial(async () => {
      if (!existsSync(join(this.root, ".git"))) return null;
      const ref = sha ?? "HEAD";
      const listed = await this.gitOrNull(
        "ls-tree",
        "-r",
        "--name-only",
        "-z",
        ref,
        "--",
        `${relDir}/`,
      );
      if (listed === null) return null;
      const paths = listed.split("\0").filter((p) => p !== "");
      if (paths.length === 0) return null;
      const entries = await Promise.all(
        paths.map(
          async (p) => [p.slice(relDir.length + 1), await this.git("show", `${ref}:${p}`)] as const,
        ),
      );
      return Object.fromEntries(entries);
    });
  }

  public async removeUser(userId: string): Promise<void> {
    const dir = segment("user", userId);
    return this.serial(async () => {
      if (!existsSync(join(this.root, dir))) return;
      await rm(join(this.root, dir), { recursive: true, force: true });
      if (existsSync(join(this.root, ".git"))) await this.commit(dir, `forget ${userId}`);
    });
  }

  private relDir(userId: string, name: string): string {
    return `${segment("user", userId)}/${segment("name", name)}`;
  }

  /** One git operation at a time: concurrent callers would race on the index. */
  private serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async ensureRepo(): Promise<void> {
    await mkdir(this.root, { recursive: true });
    if (!existsSync(join(this.root, ".git"))) await this.git("init", "--quiet");
  }

  /** Stages the directory, commits even when nothing changed, and returns the new sha. */
  private async commit(relDir: string, message: string): Promise<string> {
    await this.git("add", "-A", "--", relDir);
    await this.git(...COMMITTER, "commit", "--quiet", "--allow-empty", "-m", message);
    return (await this.git("rev-parse", "HEAD")).trim();
  }

  private async git(...args: string[]): Promise<string> {
    const result = await this.run(args);
    if (result.code !== 0) throw new Error(`git ${args[0]} failed: ${result.err.trim()}`);
    return result.out;
  }

  private async gitOrNull(...args: string[]): Promise<string | null> {
    const result = await this.run(args);
    return result.code === 0 ? result.out : null;
  }

  private async run(args: readonly string[]): Promise<{ code: number; out: string; err: string }> {
    const proc = Bun.spawn(["git", "-C", this.root, ...args], { stdout: "pipe", stderr: "pipe" });
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { code, out, err };
  }
}
