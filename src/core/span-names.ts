/** The span names that something besides their producer reads: the trace read model, the store. */
export const SPAN_NAME = {
  turn: "turn",
  gate1: "gate1",
  gate2: "gate2",
  gate4: "gate4",
  loop: "loop",
  /** One model round trip inside a Loop. */
  step: "step",
  chat: "chat",
  toolsLoad: "tools.load",
  toolRefused: "tool_call.refused",
  toolRetry: "tool.retry",
  approvalWait: "approval.wait",
  messageStore: "message.store",
  extractApply: "extract.apply",
  reply: "reply",
  reflectionRun: "reflection.run",
} as const;

/** A span that ran a tool is `tool.<name>`. */
export const TOOL_SPAN_PREFIX = "tool.";
/** A job's span is `job.<kind>`. */
export const JOB_SPAN_PREFIX = "job.";
/** Stands for a tool the registry does not know: the model chose the name, so no span holds it. */
export const UNKNOWN_TOOL_NAME = "unknown";

/** The span attribute keys the trace read model reads. */
export const SPAN_ATTRIBUTE = {
  model: "gen_ai.request.model",
  inputTokens: "gen_ai.usage.input_tokens",
  outputTokens: "gen_ai.usage.output_tokens",
  finishReason: "gen_ai.response.finish_reason",
  loopStopReason: "loop.stop_reason",
  stepToolCalls: "step.tool_calls",
  gate1Verdict: "gate1.verdict",
  gate2Verdict: "gate2.verdict",
  gate3Verdict: "gate3.verdict",
  gate4Verdict: "gate4.verdict",
  approvalDecision: "approval.decision",
  toolCallId: "tool.call_id",
  toolRecordId: "tool.record_id",
  toolName: "tool.name",
} as const;
