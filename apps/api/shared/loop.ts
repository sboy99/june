import type { IApprovalPause, IAuditLog, IEventBus, IGuard, ILoopRunner, IModelGateway, ISandboxFactory, ITracer, Policy, Principal } from "@june/core";
import { GuardPipeline, ArgsRedactionCheck, ToolPolicyCheck, redactSecretsAndPii } from "@june/guard";
import { LoopRunner, createStoredForm } from "@june/loop";
import { FilesListTool, FilesReadTool, FilesWriteTool, ToolRegistry } from "@june/tools";

export interface ToolGateDeps {
  readonly audit: IAuditLog;
  readonly events: IEventBus;
  readonly policies: Partial<Record<Principal, Policy>>;
}

/** Gate 2. Check order is redaction, then policy (deliberate): the verdict always carries redacted args. */
export function createToolGate({ audit, events, policies }: ToolGateDeps): IGuard {
  return new GuardPipeline(2, [new ArgsRedactionCheck(), new ToolPolicyCheck(policies)], audit, events);
}

export interface LoopDeps extends ToolGateDeps {
  readonly gateway: IModelGateway;
  readonly sandboxes: ISandboxFactory;
  readonly tracer: ITracer;
  readonly approvals: IApprovalPause;
  /** Cap for stored tool args and results (`JUNE_TOOL_OUTPUT_MAX_BYTES`). */
  readonly outputMaxChars: number;
}

/**
 * Factory for the production Loop: Gate 2, the tool registry and the stored-form redactor.
 * `main.ts` and the evals both call it, so an eval cannot run against a different Loop.
 */
export function createLoop(deps: LoopDeps): ILoopRunner {
  return new LoopRunner(
    deps.gateway,
    new ToolRegistry([
      new FilesReadTool(deps.sandboxes),
      new FilesListTool(deps.sandboxes),
      new FilesWriteTool(deps.sandboxes),
    ]),
    createToolGate(deps),
    deps.tracer,
    createStoredForm(redactSecretsAndPii, deps.outputMaxChars),
    deps.approvals,
  );
}
