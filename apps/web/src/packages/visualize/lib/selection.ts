import {
  type CallId,
  callIdSchema,
  type TraceId,
  type TraceStepId,
  traceIdSchema,
} from "@june/contracts/ids";
import { create } from "zustand";

type Selection = {
  /** Undefined until a run is picked: the newest then shows. */
  readonly traceId: TraceId | undefined;
  /** Undefined until a step is picked: the run's first LLM step then shows. */
  readonly stepId: TraceStepId | undefined;
  /** The tool call whose step was asked for from outside, until a step is picked here. */
  readonly callId: CallId | undefined;
  readonly selectRun: (traceId: TraceId) => void;
  readonly selectStep: (stepId: TraceStepId) => void;
};

export const useSelection = create<Selection>()((set) => ({
  traceId: undefined,
  stepId: undefined,
  callId: undefined,
  selectRun: (traceId) => set({ traceId, stepId: undefined, callId: undefined }),
  selectStep: (stepId) => set({ stepId, callId: undefined }),
}));

/** A step as a tool row in chat knows it: the run, and the tool call the step ran. */
export type ToolCallStep = { readonly traceId: string; readonly callId: string };

/** Sets what Visualize shows next: the step of a tool call, or, with none, the newest run. */
export function showInVisualize(step?: ToolCallStep): void {
  useSelection.setState({
    traceId: step && traceIdSchema.parse(step.traceId),
    callId: step && callIdSchema.parse(step.callId),
    stepId: undefined,
  });
}
