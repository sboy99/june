import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

import type { Envelope, ISandbox, ISandboxFactory, SandboxProfile } from "@june/core";

import type { DockerCli } from "./docker-cli.ts";
import { DockerSandbox } from "./docker-sandbox.ts";

export interface SandboxFactoryOptions {
  /** Host directory holding `<user_id>/<session_id>/` workspaces. Keep it outside the database directory's files. */
  readonly workspaceRoot: string;
  readonly image: string;
  /** Heavier image with the headless browser, for the `browser` profile. Built separately from `image`. */
  readonly browserImage?: string;
  readonly idleMs: number;
  readonly cpus: string;
  readonly memory: string;
  readonly runtime?: string;
  readonly user?: string;
  /** Told when a Sandbox's background cleanup fails. */
  readonly warn?: (message: string) => void;
}

const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const CONTAINER_PREFIX = "june-sbx";

function safeSegment(kind: string, value: string): string {
  if (!SAFE_SEGMENT.test(value)) throw new Error(`Invalid ${kind} for sandbox workspace`);
  return value;
}

/** Host path of a Session's workspace: `<root>/<user_id>/<session_id>`. */
export function workspacePath(root: string, userId: string, sessionId: string): string {
  return join(resolve(root), safeSegment("user id", userId), safeSegment("session id", sessionId));
}

/**
 * Hands out one DockerSandbox per Session. The container itself is created lazily by the sandbox
 * on its first call; the workspace directory is created here and never deleted.
 */
export class DockerSandboxFactory implements ISandboxFactory {
  private readonly sandboxes = new Map<string, DockerSandbox>();

  constructor(
    private readonly options: SandboxFactoryOptions,
    private readonly docker: DockerCli,
  ) {}

  public forSession(envelope: Envelope, profile: SandboxProfile = "default"): ISandbox {
    const { userId, sessionId } = envelope;
    const browser = profile === "browser";
    if (browser && this.options.browserImage === undefined)
      throw new Error("No browser image configured for the browser Sandbox");
    const workspaceDir = workspacePath(this.options.workspaceRoot, userId, sessionId);
    const suffix = browser ? "-browser" : "";
    const key = `${userId}/${sessionId}${suffix}`;
    const existing = this.sandboxes.get(key);
    if (existing !== undefined) return existing;

    mkdirSync(workspaceDir, { recursive: true });
    const { workspaceRoot: _root, browserImage, ...rest } = this.options;
    const sandbox = new DockerSandbox(
      {
        ...rest,
        image: browser && browserImage !== undefined ? browserImage : rest.image,
        network: browser,
        containerName: `${CONTAINER_PREFIX}-${userId}-${sessionId}${suffix}`,
        workspaceDir,
      },
      this.docker,
    );
    this.sandboxes.set(key, sandbox);
    return sandbox;
  }

  /** Removes every container. Call on process shutdown; workspaces stay. */
  public async disposeAll(): Promise<void> {
    const all = [...this.sandboxes.values()];
    this.sandboxes.clear();
    await Promise.all(all.map((s) => s.dispose()));
  }
}
