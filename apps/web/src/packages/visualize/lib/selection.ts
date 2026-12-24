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
  readonly traceStepId: TraceStepId | undefined;
  /** The tool call whose step was asked for from outside, until a step is picked here. */
  readonly callId: CallId | undefined;
  readonly selectRun: (traceId: TraceId) => void;
  readonly selectTraceStep: (traceStepId: TraceStepId) => void;
};

export const useSelection = create<Selection>()((set) => ({
  traceId: undefined,
  traceStepId: undefined,
  callId: undefined,
  selectRun: (traceId) => set({ traceId, traceStepId: undefined, callId: undefined }),
  selectTraceStep: (traceStepId) => set({ traceStepId, callId: undefined }),
}));

/** A step as a tool row in chat knows it: the run, and the tool call the step ran. */
export type ToolCallTraceStep = { readonly traceId: string; readonly callId: string };

/** Sets what Visualize shows next: the step of a tool call, or, with none, the newest run. */
export function showInVisualize(traceStep?: ToolCallTraceStep): void {
  useSelection.setState({
    traceId: traceStep && traceIdSchema.parse(traceStep.traceId),
    callId: traceStep && callIdSchema.parse(traceStep.callId),
    traceStepId: undefined,
  });
}
