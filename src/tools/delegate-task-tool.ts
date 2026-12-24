import { recordedOutcome } from "@june/contracts/tool-calls";
import { createToolCallRecorder, isUnattended } from "@june/core";
import type {
  ChildSpend,
  Envelope,
  IClock,
  ILoopRunner,
  IPromptRegistry,
  IToolCallRepository,
  ModelMessage,
  Policy,
  StopReason,
  ToolContext,
  ToolRisk,
  ToolRule,
} from "@june/core";
import { z } from "zod";

import { BaseTool } from "./base-tool.ts";
import { ToolError } from "./tool-error.ts";
import { TOOLSET } from "./toolsets.ts";

const NO_DELEGATION_TEXT = "delegate_task has no delegation context in this Loop.";
const NO_PARENT_CALL_TEXT = "delegate_task cannot find its own stored call.";
const STOPPED_PREFIX = "sub-agent stopped: ";
const NO_ANSWER_TEXT = "The sub-agent finished without an answer.";

const schema = z.object({
  task: z.string().min(1).describe("The whole task for the sub-agent. It sees nothing else."),
});
type DelegateTaskArgs = z.infer<typeof schema>;

export interface DelegateTaskDeps {
  /** Resolved per call: the tool is built before the Loop that hosts it. */
  readonly loop: () => ILoopRunner;
  /** The `subagent` Policy: its Grant and budgets cap every child. */
  readonly subagentPolicy: Policy;
  /** Child Tool calls are stored here, linked to the parent's call. */
  readonly toolCalls: IToolCallRepository;
  /** `intersectGrants` from `src/guard`; injected because a module imports only core. */
  /** Stamps the child's stored Tool calls. */
  readonly clock: IClock;
  /** Holds the `subagent` prompt. */
  readonly prompts: IPromptRegistry;
  readonly intersectGrants: (a: readonly ToolRule[], b: readonly ToolRule[]) => readonly ToolRule[];
}

/**
 * Runs a child Loop synchronously inside the parent's Tool call: Principal `subagent`, same Session,
 * context of the task text only, depth 1. The child's Grant is the parent's intersected with the
 * `subagent` Policy, its budgets at most half the parent's remaining, and its spend is charged to
 * the parent. Its Tool calls are stored with the parent's call id; its messages are not. Only its
 * final answer returns (the Loop wraps every tool result as untrusted data).
 */
export class DelegateTaskTool extends BaseTool<DelegateTaskArgs> {
  readonly name = "delegate_task";
  readonly description =
    "Hand one self-contained task to a sub-agent with fewer permissions and a smaller budget. It sees only the task text. Returns its final answer.";
  readonly risk: ToolRisk = "low";
  readonly toolset = TOOLSET.background;
  protected readonly schema = schema;

  constructor(private readonly deps: DelegateTaskDeps) {
    super();
  }

  protected async run(
    { task }: DelegateTaskArgs,
    envelope: Envelope,
    ctx?: ToolContext,
  ): Promise<string> {
    if (isUnattended(envelope.principal))
      throw new ToolError("delegate_task is not available to a sub-agent.");
    const delegation = ctx?.delegation;
    if (!delegation) throw new ToolError(NO_DELEGATION_TEXT);
    const parentRow = await this.deps.toolCalls.findById(envelope.userId, delegation.toolCallId);
    if (!parentRow) throw new ToolError(NO_PARENT_CALL_TEXT);

    const { subagentPolicy } = this.deps;
    const policy: Policy = {
      principal: "subagent",
      grant: this.deps.intersectGrants(delegation.policy.grant, subagentPolicy.grant),
      budgets: delegation.childBudgets(subagentPolicy.budgets),
    };
    const child: Envelope = { ...envelope, principal: "subagent" };
    const context: readonly ModelMessage[] = [
      { role: "system", content: this.deps.prompts.get("subagent").text },
      { role: "user", content: task },
    ];
    const signal = ctx.signal ?? new AbortController().signal;
    const events = this.deps.loop().run(child, context, policy, signal, delegation.span);

    const recorder = createToolCallRecorder(
      this.deps.toolCalls,
      this.deps.clock,
      {
        envelope: child,
        messageId: parentRow.messageId,
        parentToolCallId: delegation.toolCallId,
      },
      recordedOutcome,
    );
    let answer = "";
    let stopReason: StopReason = "end";
    // `done` is the full spend; a Loop cut off before it leaves only the cost of the Tool calls it finished.
    let spend: ChildSpend = { tokens: 0, costUsd: 0 };
    try {
      for await (const event of events) {
        if (event.type === "delta") answer += event.text;
        else if (event.type === "tool_call") answer = "";
        else if (event.type === "tool_result")
          spend = { ...spend, costUsd: spend.costUsd + (event.costUsd ?? 0) };
        else if (event.type === "done") {
          stopReason = event.stopReason;
          spend = {
            tokens: event.usage.inputTokens + event.usage.outputTokens,
            costUsd: event.costUsd,
          };
        }
        await recorder.record(event);
      }
    } finally {
      delegation.charge(spend);
    }
    const text = answer.trim() === "" ? NO_ANSWER_TEXT : answer;
    return stopReason === "end" ? text : `${STOPPED_PREFIX}${stopReason}\n${text}`;
  }
}
