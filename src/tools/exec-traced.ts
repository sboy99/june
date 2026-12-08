import type { ExecResult, ISandbox, ToolContext } from "@june/core";

/** Runs a command in the Sandbox inside a `sandbox.exec` span, stopping it when the call's signal aborts. */
export function execTraced(
  sandbox: ISandbox,
  command: string,
  options: { readonly timeoutMs?: number },
  ctx: ToolContext | undefined,
): Promise<ExecResult> {
  const run = (): Promise<ExecResult> =>
    sandbox.exec(command, { ...options, ...(ctx?.signal ? { signal: ctx.signal } : {}) });
  return ctx?.trace ? ctx.trace("sandbox.exec", run) : run();
}
