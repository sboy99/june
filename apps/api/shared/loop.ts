import { toolBudgetTokens, type ToolsetConfig } from "@june/config";
import type {
  ContextWindow,
  EmbeddingVersion,
  IApprovalPause,
  IAuditLog,
  IClock,
  IEmbedder,
  IEventBus,
  IGuard,
  IIdGenerator,
  IJobStore,
  ILoopRunner,
  IMetrics,
  IModelGateway,
  IPromptRegistry,
  ISandboxFactory,
  IScheduleRepository,
  ISkillRepository,
  ITool,
  IToolCallRepository,
  IToolMatcher,
  IToolOffer,
  ITracer,
  ModelPriceTable,
  Policy,
  Principal,
} from "@june/core";
import {
  ArgsRedactionCheck,
  GuardPipeline,
  intersectGrants,
  redactSecretsAndPii,
  ToolPolicyCheck,
} from "@june/guard";
import {
  ContextCompactor,
  createStoredForm,
  LoopRunner,
  PriceTable,
  ToolsetSelector,
} from "@june/loop";
import { nextFireAfter } from "@june/scheduler";
import {
  BrowserTool,
  CronjobTool,
  DelegateTaskTool,
  FilesListTool,
  FilesReadTool,
  FilesWriteTool,
  ShellTool,
  SkillManageTool,
  ToolRegistry,
  TOOLSET_DESCRIPTIONS,
} from "@june/tools";

/** What toolset selection needs: the query embedder (shared with Recall) and the active Embedding version. */
export interface ToolsetDeps {
  readonly embedder: IEmbedder;
  readonly versions: { get(): Promise<EmbeddingVersion | null> };
  readonly config: ToolsetConfig;
}

export interface ToolGateDeps {
  readonly audit: IAuditLog;
  readonly events: IEventBus;
  readonly policies: Partial<Record<Principal, Policy>>;
  readonly clock: IClock;
  /** Counts Gate 2 verdicts and model cost. */
  readonly metrics?: IMetrics;
}

/** Gate 2. Check order is redaction, then policy (deliberate): the verdict always carries redacted args. */
export function createToolGate({ audit, events, policies, clock, metrics }: ToolGateDeps): IGuard {
  return new GuardPipeline(
    2,
    [new ArgsRedactionCheck(), new ToolPolicyCheck(policies)],
    audit,
    events,
    clock,
    metrics,
  );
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
  /** The `main` Tier window: compaction keeps the input within `window − reserve`; the reserve is `max_tokens`. */
  readonly window: ContextWindow;
  /** Tools registered after the built-ins, e.g. MCP tools. The Policy still decides whether the model sees or may call them. */
  readonly extraTools?: readonly ITool[];
  /**
   * Turns on `delegate_task`. Needs a `subagent` Policy in `policies`. Child Tool calls are stored
   * in `toolCalls`, linked to the parent's call.
   */
  readonly delegation?: {
    readonly toolCalls: IToolCallRepository;
    readonly prompts: IPromptRegistry;
  };
  /** Turns on `cronjob`: the user's Schedules are created, listed and deleted through it. */
  readonly schedules?: IScheduleRepository;
  /** Turns on `skill_manage`: reads the user's Skills and queues rollback and deactivation as worker jobs. Never writes the skills repo. */
  readonly skillManage?: {
    readonly skills: Pick<ISkillRepository, "find" | "listByUser" | "listVersions">;
    readonly jobs: Pick<IJobStore, "insert">;
  };
  readonly ids: IIdGenerator;
  /**
   * Turns on toolset selection by intent for every Loop it runs: chat Turns, Runs and sub-agents.
   * Absent: every granted tool is offered.
   */
  readonly toolsets?: ToolsetDeps;
}

function createSelector(deps: LoopDeps): ToolsetSelector | undefined {
  if (!deps.toolsets) return undefined;
  const { embedder, versions, config } = deps.toolsets;
  return new ToolsetSelector({
    embedder,
    versions,
    tracer: deps.tracer,
    threshold: config.threshold,
    maxMatched: config.maxMatched,
    budgetTokens: toolBudgetTokens(config, deps.window.windowTokens),
    descriptions: TOOLSET_DESCRIPTIONS,
    warn: deps.warn,
  });
}

/**
 * Factory for the production Loop: Gate 2, the tool registry and the stored-form redactor.
 * `main.ts` and the evals both call it, so an eval cannot run against a different Loop.
 */
export function createLoop(deps: LoopDeps): ILoopRunner & IToolOffer & IToolMatcher {
  // The network Grant for the browser tool is its Policy rule: a non-deny rule for `browser`.
  const browserGranted = (principal: Principal): boolean =>
    deps.policies[principal]?.grant.some(
      (rule) => rule.tool === "browser" && rule.verdict !== "deny",
    ) ?? false;
  const subagentPolicy = deps.policies.subagent;
  if (deps.delegation && !subagentPolicy)
    throw new Error("Invalid policy: delegation needs a policy for the subagent principal");
  // The sub-agent tool runs child Loops on the Loop it is registered in, so it reaches it lazily.
  let loop: LoopRunner | undefined;
  const delegateTask =
    deps.delegation && subagentPolicy
      ? [
          new DelegateTaskTool({
            loop: () => {
              if (!loop) throw new Error("Loop is not built yet");
              return loop;
            },
            subagentPolicy,
            toolCalls: deps.delegation.toolCalls,
            prompts: deps.delegation.prompts,
            intersectGrants,
            clock: deps.clock,
          }),
        ]
      : [];
  const cronjob = deps.schedules
    ? [
        new CronjobTool({
          schedules: deps.schedules,
          nextFireAfter,
          redact: redactSecretsAndPii,
          clock: deps.clock,
          ids: deps.ids,
        }),
      ]
    : [];
  const skillManage = deps.skillManage
    ? [new SkillManageTool({ ...deps.skillManage, clock: deps.clock, ids: deps.ids })]
    : [];
  const selector = createSelector(deps);
  loop = new LoopRunner(
    deps.gateway,
    new ToolRegistry([
      new FilesReadTool(deps.sandboxes),
      new FilesListTool(deps.sandboxes),
      new FilesWriteTool(deps.sandboxes),
      new ShellTool(deps.sandboxes, deps.outputMaxChars),
      new BrowserTool(deps.sandboxes, browserGranted, deps.outputMaxChars),
      ...delegateTask,
      ...cronjob,
      ...skillManage,
      ...(deps.extraTools ?? []),
    ]),
    createToolGate(deps),
    deps.tracer,
    createStoredForm(redactSecretsAndPii, deps.outputMaxChars),
    {
      audit: deps.audit,
      approvals: deps.approvals,
      prices: new PriceTable(deps.prices, deps.warn),
      compactor: new ContextCompactor(deps.window),
      reserveTokens: deps.window.reserveTokens,
      clock: deps.clock,
      ids: deps.ids,
      ...(deps.metrics ? { metrics: deps.metrics } : {}),
      ...(selector ? { selector } : {}),
      toolsetDescriptions: TOOLSET_DESCRIPTIONS,
    },
  );
  return loop;
}
