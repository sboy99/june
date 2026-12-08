import type { Envelope } from "./envelope.ts";

export interface ExecOptions {
  readonly timeoutMs?: number;
  /** Working directory inside the sandbox; defaults to `/work`. */
  readonly cwd?: string;
  readonly signal?: AbortSignal;
}

export interface ExecResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface DirEntry {
  readonly name: string;
  readonly kind: "file" | "dir";
}

/** Isolated execution environment for one Session. Container lifecycle is not part of this interface. */
export interface ISandbox {
  exec(command: string, opts?: ExecOptions): Promise<ExecResult>;
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
  listDir(path: string): Promise<readonly DirEntry[]>;
  /** The absolute path after following every symlink; a missing tail is kept as written. Tools use it to keep paths inside `/work`. */
  realPath(path: string): Promise<string>;
  dispose(): Promise<void>;
}

export interface ISandboxFactory {
  forSession(envelope: Envelope): ISandbox;
}
