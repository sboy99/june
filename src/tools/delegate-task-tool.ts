import { z } from "zod";
import { isUnattended } from "@june/core";
import type {
  Envelope,
  ILoopRunner,
  IToolCallRepository,
  LoopEvent,
  ModelMessage,
  Policy,
  ToolContext,
  ToolRisk,
  ToolRule,
} from "@june/core";
import { BaseTool } from "./base-tool.ts";
import { ToolError } from "./tool-error.ts";

const SUBAGENT_INSTRUCTIONS =
  "You are a sub-agent given one task. Do it with the tools you have, then reply with the final answer only.";
const NO_ANSWER_TEXT = "The sub-agent finished without an answer.";

const schema = z.object({ task: z.string().min(1).describe("The whole task for the sub-agent. It sees nothing else.") });
type DelegateTaskArgs = z.infer<typeof schema>;

export interface DelegateTaskDeps {
  /** Resolved per call: the tool is built before the Loop that hosts it. */
  readonly loop: () => ILoopRunner;
  /** The `subagent` Policy: its Grant and budgets cap every child. */
  readonly subagentPolicy: Policy;
  /** Child Tool calls are stored here, linked to the parent's call. */
  readonly toolCalls: IToolCallRepository;
  /** `intersectGrants` from `src/guard`; injected because a module imports only core. */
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
  protected readonly schema = schema;

  constructor(private readonly deps: DelegateTaskDeps) {
    super();
  }

  protected async run({ task }: DelegateTaskArgs, envelope: Envelope, ctx?: ToolContext): Promise<string> {
    if (isUnattended(envelope.principal)) throw new ToolError("delegate_task is not available to a sub-agent.");
    const delegation = ctx?.delegation;
    if (!delegation) throw new ToolError("delegate_task cannot run here.");
    const parentRow = await this.deps.toolCalls.findById(envelope.userId, delegation.toolCallId);
    if (!parentRow) throw new ToolError("delegate_task cannot run here.");

    const { subagentPolicy } = this.deps;
    const policy: Policy = {
      principal: "subagent",
      grant: this.deps.intersectGrants(delegation.policy.grant, subagentPolicy.grant),
      budgets: delegation.childBudgets(subagentPolicy.budgets),
    };
    const child: Envelope = { ...envelope, principal: "subagent" };
    const context: readonly ModelMessage[] = [
      { role: "system", content: SUBAGENT_INSTRUCTIONS },
      { role: "user", content: task },
    ];
    const signal = ctx.signal ?? new AbortController().signal;
    const events = this.deps.loop().run(child, context, policy, signal, delegation.span);

    const rowIds = new Map<string, string>();
    let answer = "";
    let spend = { tokens: 0, costUsd: 0 };
    try {
      for await (const event of events) {
        if (event.type === "delta") answer += event.text;
        else if (event.type === "tool_call") {
          answer = "";
          await this.storeCall(child, parentRow.messageId, delegation.toolCallId, event, rowIds);
        } else if (event.type === "tool_result") await this.storeOutcome(child, event, rowIds);
        else if (event.type === "done") {
          spend = { tokens: event.usage.inputTokens + event.usage.outputTokens, costUsd: event.costUsd };
        }
      }
    } finally {
      delegation.charge(spend);
    }
    return answer.trim() === "" ? NO_ANSWER_TEXT : answer;
  }

  private async storeCall(
    envelope: Envelope,
    messageId: string,
    parentToolCallId: string,
    { call, verdict, recordId }: Extract<LoopEvent, { type: "tool_call" }>,
    rowIds: Map<string, string>,
  ): Promise<void> {
    rowIds.set(call.callId, recordId);
    await this.deps.toolCalls.insert({
      id: recordId,
      userId: envelope.userId,
      sessionId: envelope.sessionId,
      messageId,
      parentToolCallId,
      callId: call.callId,
      tool: call.toolName,
      args: call.args,
      verdict,
      ok: null,
      output: null,
      costUsd: 0,
      traceId: envelope.traceId,
      createdAt: new Date().toISOString(),
    });
  }

  private async storeOutcome(
    envelope: Envelope,
    event: Extract<LoopEvent, { type: "tool_result" }>,
    rowIds: ReadonlyMap<string, string>,
  ): Promise<void> {
    const rowId = rowIds.get(event.callId);
    if (!event.ran || rowId === undefined) return;
    await this.deps.toolCalls.recordOutcome(envelope.userId, rowId, { ...event.result, costUsd: event.costUsd ?? 0 });
  }
}
