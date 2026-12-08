export type SandboxFailureKind = "sandbox" | "timeout";

/**
 * The Sandbox itself failed (container would not start, a call timed out), as opposed to a command
 * that ran and exited non-zero. The only failure the tool runtime retries (once).
 * An `Error` marked by name and `kind`, built by `sandboxFailure`: core declares no classes.
 */
export interface SandboxFailure extends Error {
  readonly name: "SandboxFailure";
  readonly kind: SandboxFailureKind;
}

const SANDBOX_FAILURE_NAME = "SandboxFailure";

export function sandboxFailure(kind: SandboxFailureKind, message: string): SandboxFailure {
  const error = new Error(message);
  return Object.assign(error, { name: SANDBOX_FAILURE_NAME, kind }) as SandboxFailure;
}

export function isSandboxFailure(error: unknown): error is SandboxFailure {
  return error instanceof Error && error.name === SANDBOX_FAILURE_NAME && "kind" in error;
}
