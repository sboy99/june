import type { ExecResult } from "@june/core";

export interface DockerRunOptions {
  readonly stdin?: string;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface DockerRunResult extends ExecResult {
  readonly timedOut: boolean;
}

/** Runs one `docker` command line. The seam between DockerSandbox and the real binary. */
export interface DockerCli {
  run(args: readonly string[], opts?: DockerRunOptions): Promise<DockerRunResult>;
}

const SPAWN_FAILED_EXIT = 127;
const TIMEOUT_EXIT = 124;

/** DockerCli backed by the `docker` binary (or any compatible CLI, e.g. podman). */
export class BunDockerCli implements DockerCli {
  constructor(private readonly binary: string = "docker") {}

  public async run(args: readonly string[], opts: DockerRunOptions = {}): Promise<DockerRunResult> {
    let timedOut = false;
    const controller = new AbortController();
    const onAbort = (): void => controller.abort();
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    const timer =
      opts.timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, opts.timeoutMs);
    try {
      const proc = Bun.spawn([this.binary, ...args], {
        stdin: opts.stdin === undefined ? "ignore" : new Blob([opts.stdin]),
        stdout: "pipe",
        stderr: "pipe",
        signal: controller.signal,
      });
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      return { exitCode: timedOut ? TIMEOUT_EXIT : exitCode, stdout, stderr, timedOut };
    } catch (error) {
      if (timedOut) return { exitCode: TIMEOUT_EXIT, stdout: "", stderr: "timed out", timedOut };
      const reason = error instanceof Error ? error.message : "spawn failed";
      return { exitCode: SPAWN_FAILED_EXIT, stdout: "", stderr: reason, timedOut: false };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
    }
  }
}
