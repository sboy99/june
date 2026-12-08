import { posix } from "node:path";
import type { DirEntry, ExecOptions, ExecResult, ISandbox } from "@june/core";

export const WORK_DIR = "/work";
const TMP_DIR = "/tmp";
const WRITABLE_ROOTS: readonly string[] = [WORK_DIR, TMP_DIR];
const COMMAND_NOT_FOUND = 127;
const MAX_SYMLINK_HOPS = 40;

export type ScriptedExec = ExecResult | ((command: string, opts?: ExecOptions) => ExecResult);

export interface FakeSandboxOptions {
  /** Exact command string to its result. Unscripted commands exit 127. */
  readonly script?: Readonly<Record<string, ScriptedExec>>;
  readonly files?: Readonly<Record<string, string>>;
  /** Symlink path to its target, so tests can prove a link out of /work is refused. */
  readonly symlinks?: Readonly<Record<string, string>>;
}

/** Resolves a sandbox path the way the container would: relative paths start at /work. */
export function resolveSandboxPath(path: string): string {
  return posix.resolve(WORK_DIR, path);
}

function isWritable(path: string): boolean {
  return WRITABLE_ROOTS.some((root) => path === root || path.startsWith(`${root}/`));
}

/** In-memory filesystem and scripted exec. Stands in for DockerSandbox in unit tests and hard Evals. */
export class FakeSandbox implements ISandbox {
  private readonly files = new Map<string, string>();
  private readonly script: Readonly<Record<string, ScriptedExec>>;
  private readonly executed: string[] = [];
  private readonly symlinks = new Map<string, string>();

  constructor(options: FakeSandboxOptions = {}) {
    this.script = options.script ?? {};
    for (const [link, target] of Object.entries(options.symlinks ?? {})) {
      this.symlinks.set(resolveSandboxPath(link), resolveSandboxPath(target));
    }
    for (const [path, content] of Object.entries(options.files ?? {})) {
      this.files.set(resolveSandboxPath(path), content);
    }
  }

  /** Every command passed to `exec`, in order. */
  get commands(): readonly string[] {
    return [...this.executed];
  }

  async exec(command: string, opts?: ExecOptions): Promise<ExecResult> {
    this.executed.push(command);
    const scripted = this.script[command];
    if (scripted === undefined) {
      return { exitCode: COMMAND_NOT_FOUND, stdout: "", stderr: `${command}: command not found` };
    }
    return typeof scripted === "function" ? scripted(command, opts) : scripted;
  }

  async readFile(path: string): Promise<string> {
    const content = this.files.get(resolveSandboxPath(path));
    if (content === undefined) throw new Error(`No such file: ${path}`);
    return content;
  }

  async writeFile(path: string, content: string): Promise<void> {
    const full = resolveSandboxPath(path);
    if (!isWritable(full)) throw new Error(`Read-only file system: ${path}`);
    this.files.set(full, content);
  }

  async listDir(path: string): Promise<readonly DirEntry[]> {
    const dir = resolveSandboxPath(path);
    const prefix = dir === "/" ? "/" : `${dir}/`;
    const found = new Map<string, DirEntry>();
    for (const file of this.files.keys()) {
      if (!file.startsWith(prefix)) continue;
      const [name, ...rest] = file.slice(prefix.length).split("/");
      if (name === undefined || name === "") continue;
      found.set(name, { name, kind: rest.length > 0 ? "dir" : "file" });
    }
    const isRoot = dir === WORK_DIR || dir === TMP_DIR;
    if (found.size === 0 && !isRoot) throw new Error(`No such directory: ${path}`);
    return [...found.values()];
  }

  async realPath(path: string): Promise<string> {
    let current = resolveSandboxPath(path);
    for (let hops = 0; hops < MAX_SYMLINK_HOPS; hops += 1) {
      const link = [...this.symlinks].find(([from]) => current === from || current.startsWith(`${from}/`));
      if (link === undefined) return current;
      current = `${link[1]}${current.slice(link[0].length)}`;
    }
    throw new Error(`Too many levels of symbolic links: ${path}`);
  }

  async dispose(): Promise<void> {}
}
