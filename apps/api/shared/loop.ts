import type {
  IApprovalPause,
  IAuditLog,
  IEventBus,
  IGuard,
  ILoopRunner,
  IModelGateway,
  ITool,
  ISandboxFactory,
  ITracer,
  ModelPriceTable,
  Policy,
  Principal,
} from "@june/core";
import { GuardPipeline, ArgsRedactionCheck, ToolPolicyCheck, redactSecretsAndPii } from "@june/guard";
import { ContextCompactor, LoopRunner, PriceTable, createStoredForm, type ContextCompactorOptions } from "@june/loop";
import { BrowserTool, FilesListTool, FilesReadTool, FilesWriteTool, ShellTool, ToolRegistry } from "@june/tools";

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
  /** Model prices; an unknown model costs zero and is logged once through `warn`. */
  readonly prices: ModelPriceTable;
  readonly warn: (message: string) => void;
  readonly compaction: ContextCompactorOptions;
  /** Tools registered after the built-ins, e.g. MCP tools. The Policy still decides whether the model sees or may call them. */
  readonly extraTools?: readonly ITool[];
  /** Clock for the wall-clock budget. Tests only. */
  readonly now?: () => number;
}

/**
 * Factory for the production Loop: Gate 2, the tool registry and the stored-form redactor.
 * `main.ts` and the evals both call it, so an eval cannot run against a different Loop.
 */
export function createLoop(deps: LoopDeps): ILoopRunner {
  // The network Grant for the browser tool is its Policy rule: a non-deny rule for `browser`.
  const browserGranted = (principal: Principal): boolean =>
    deps.policies[principal]?.grant.some((rule) => rule.tool === "browser" && rule.verdict !== "deny") ?? false;
  return new LoopRunner(
    deps.gateway,
    new ToolRegistry([
      new FilesReadTool(deps.sandboxes),
      new FilesListTool(deps.sandboxes),
      new FilesWriteTool(deps.sandboxes),
      new ShellTool(deps.sandboxes, deps.outputMaxChars),
      new BrowserTool(deps.sandboxes, browserGranted, deps.outputMaxChars),
      ...(deps.extraTools ?? []),
    ]),
    createToolGate(deps),
    deps.tracer,
    createStoredForm(redactSecretsAndPii, deps.outputMaxChars),
    {
      audit: deps.audit,
      approvals: deps.approvals,
      prices: new PriceTable(deps.prices, deps.warn),
      compactor: new ContextCompactor(deps.compaction),
      ...(deps.now ? { now: deps.now } : {}),
    },
  );
}
