import type { Config } from "@june/config";
import { BunDockerCli, DockerSandboxFactory } from "@june/sandbox";

/**
 * The Docker Sandbox factory both composition roots build from the same config (ADR-0006).
 * Files written by the Sandbox must belong to the host user, so the container runs as that uid:gid.
 */
export function createDockerSandboxes(
  config: Config,
  warn: (message: string) => void,
): DockerSandboxFactory {
  return new DockerSandboxFactory(
    {
      workspaceRoot: config.workspaceRoot,
      image: config.sandboxImage,
      browserImage: config.browserImage,
      idleMs: config.sandboxIdleMs,
      cpus: config.sandboxCpus,
      memory: config.sandboxMemory,
      warn,
      ...(config.sandboxRuntime ? { runtime: config.sandboxRuntime } : {}),
      ...(process.getuid && process.getgid
        ? { user: `${process.getuid()}:${process.getgid()}` }
        : {}),
    },
    new BunDockerCli(),
  );
}
