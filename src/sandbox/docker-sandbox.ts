import { sandboxFailure, WORK_DIR } from "@june/core";
import type { DirEntry, ExecOptions, ExecResult, ISandbox } from "@june/core";

import type { DockerCli } from "./docker-cli.ts";
import { resolveSandboxPath } from "./sandbox-paths.ts";

export interface DockerSandboxOptions {
  readonly containerName: string;
  /** Absolute host directory mounted at /work. */
  readonly workspaceDir: string;
  readonly image: string;
  /** Container removed after this long without a call. */
  readonly idleMs: number;
  readonly cpus: string;
  readonly memory: string;
  /** `--runtime` value, e.g. `runsc` for gVisor. Unset uses the Docker default. */
  readonly runtime?: string;
  /** `--user` value, `uid:gid`, so files written to the workspace belong to the host user. */
  readonly user?: string;
  /** Default off (`--network=none`). Only the browser profile turns it on. */
  readonly network?: boolean;
  /** Told when a background cleanup fails. Receives a message with the error class only, never its text. */
  readonly warn?: (message: string) => void;
}

const DEFAULT_EXEC_TIMEOUT_MS = 60_000;
const TMP_SIZE = "64m";
const PIDS_LIMIT = "256";
const TIMEOUT_EXIT = 124;

const LIST_DIR_SCRIPT =
  '[ -d "$1" ] || { echo "No such directory: $1" >&2; exit 2; }; ' +
  'for f in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$f" ] || [ -L "$f" ] || continue; ' +
  'if [ -d "$f" ]; then printf "d %s\\n" "${f##*/}"; else printf "f %s\\n" "${f##*/}"; fi; done';

// BusyBox realpath has no -m: resolve the deepest existing ancestor, then re-append the missing tail.
const REAL_PATH_SCRIPT =
  'p="$1"; t=""; while [ ! -e "$p" ] && [ ! -L "$p" ] && [ "$p" != / ]; do t="/${p##*/}$t"; p="${p%/*}"; [ -n "$p" ] || p=/; done; ' +
  'r="$(realpath "$p")" || exit 1; if [ "$r" = / ]; then printf "%s\\n" "${t:-/}"; else printf "%s%s\\n" "$r" "$t"; fi';

const WRITE_FILE_SCRIPT = 'mkdir -p "$(dirname "$1")" && cat > "$1"';

/**
 * One Session's isolated container, created lazily on first use and removed after an idle period.
 * The workspace on the host survives removal; the next call starts a fresh container on it.
 */
export class DockerSandbox implements ISandbox {
  private started: Promise<void> | undefined;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly options: DockerSandboxOptions,
    private readonly docker: DockerCli,
  ) {}

  public async exec(command: string, opts: ExecOptions = {}): Promise<ExecResult> {
    await this.ensureRunning();
    try {
      const result = await this.docker.run(
        ["exec", "-w", opts.cwd ?? WORK_DIR, this.options.containerName, "sh", "-c", command],
        { timeoutMs: opts.timeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS, signal: opts.signal },
      );
      if (result.timedOut) {
        // The command may still run inside the container; removing it is the only reliable kill.
        await this.removeContainer();
        return {
          exitCode: TIMEOUT_EXIT,
          stdout: result.stdout,
          stderr: `${result.stderr}timed out`.trim(),
        };
      }
      return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr };
    } finally {
      this.armIdleTimer();
    }
  }

  public async readFile(path: string): Promise<string> {
    const result = await this.execArgs(["cat", "--", resolveSandboxPath(path)]);
    if (result.exitCode !== 0) throw new Error(`Cannot read ${path}: ${result.stderr.trim()}`);
    return result.stdout;
  }

  public async writeFile(path: string, content: string): Promise<void> {
    const result = await this.execArgs(
      ["sh", "-c", WRITE_FILE_SCRIPT, "sh", resolveSandboxPath(path)],
      content,
    );
    if (result.exitCode !== 0) throw new Error(`Cannot write ${path}: ${result.stderr.trim()}`);
  }

  public async listDir(path: string): Promise<readonly DirEntry[]> {
    const result = await this.execArgs([
      "sh",
      "-c",
      LIST_DIR_SCRIPT,
      "sh",
      resolveSandboxPath(path),
    ]);
    if (result.exitCode !== 0) throw new Error(`Cannot list ${path}: ${result.stderr.trim()}`);
    return result.stdout
      .split("\n")
      .filter((line) => line.length > 2)
      .map((line): DirEntry => ({
        name: line.slice(2),
        kind: line.startsWith("d ") ? "dir" : "file",
      }));
  }

  public async realPath(path: string): Promise<string> {
    const result = await this.execArgs([
      "sh",
      "-c",
      REAL_PATH_SCRIPT,
      "sh",
      resolveSandboxPath(path),
    ]);
    if (result.exitCode !== 0) throw new Error(`Cannot resolve ${path}: ${result.stderr.trim()}`);
    return result.stdout.trim();
  }

  public async dispose(): Promise<void> {
    await this.removeContainer();
  }

  private async execArgs(args: readonly string[], stdin?: string): Promise<ExecResult> {
    await this.ensureRunning();
    try {
      const flags = stdin === undefined ? [] : ["-i"];
      const result = await this.docker.run(
        ["exec", ...flags, "-w", WORK_DIR, this.options.containerName, ...args],
        {
          stdin,
          timeoutMs: DEFAULT_EXEC_TIMEOUT_MS,
        },
      );
      if (result.timedOut) throw sandboxFailure("timeout", "Sandbox call timed out");
      return result;
    } finally {
      this.armIdleTimer();
    }
  }

  private ensureRunning(): Promise<void> {
    this.clearIdleTimer();
    if (this.started === undefined) {
      const start = this.startContainer();
      this.started = start;
      start.catch(() => {
        if (this.started === start) this.started = undefined;
      });
    }
    return this.started;
  }

  private async startContainer(): Promise<void> {
    const { containerName: name } = this.options;
    await this.docker.run(["rm", "-f", name]); // leftover from a crashed process
    const result = await this.docker.run(this.runArgs());
    if (result.exitCode !== 0)
      throw sandboxFailure("sandbox", `Cannot start sandbox: ${result.stderr.trim()}`);
  }

  private runArgs(): readonly string[] {
    const o = this.options;
    return [
      "run",
      "-d",
      "--name",
      o.containerName,
      `--network=${o.network === true ? "bridge" : "none"}`,
      "--read-only",
      "--tmpfs",
      `/tmp:rw,size=${TMP_SIZE}`,
      "--cpus",
      o.cpus,
      "--memory",
      o.memory,
      "--pids-limit",
      PIDS_LIMIT,
      "--cap-drop=ALL",
      "--security-opt",
      "no-new-privileges",
      "-v",
      `${o.workspaceDir}:${WORK_DIR}`,
      "-w",
      WORK_DIR,
      ...(o.runtime === undefined ? [] : [`--runtime=${o.runtime}`]),
      ...(o.user === undefined ? [] : ["--user", o.user]),
      o.image,
      "sleep",
      "infinity",
    ];
  }

  private async removeContainer(): Promise<void> {
    this.clearIdleTimer();
    if (this.started === undefined) return;
    const pending = this.started;
    this.started = undefined;
    // A failed start was already reported to the call that triggered it; here we only need to
    // know whether to clean up. `rm -f` runs either way: a failed `docker run` can leave a stub.
    await pending.then(
      () => undefined,
      () => undefined,
    );
    await this.docker.run(["rm", "-f", this.options.containerName]);
  }

  private armIdleTimer(): void {
    this.clearIdleTimer();
    if (this.started === undefined) return;
    this.idleTimer = setTimeout(() => {
      this.removeContainer().catch((error: unknown) => {
        const kind = error instanceof Error ? error.name : "UnknownError";
        this.options.warn?.(
          `Sandbox idle cleanup failed (${kind}); the container may still be running`,
        );
      });
    }, this.options.idleMs);
    this.idleTimer.unref();
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== undefined) clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
  }
}
