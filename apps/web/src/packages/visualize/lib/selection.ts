import type { TraceId, TraceStepId } from "@june/contracts/ids";
import { create } from "zustand";

type Selection = {
  /** Undefined until a run is picked: the newest then shows. */
  readonly traceId: TraceId | undefined;
  /** Undefined until a step is picked: the run's first LLM step then shows. */
  readonly stepId: TraceStepId | undefined;
  readonly selectRun: (traceId: TraceId) => void;
  readonly selectStep: (stepId: TraceStepId) => void;
};

export const useSelection = create<Selection>()((set) => ({
  traceId: undefined,
  stepId: undefined,
  selectRun: (traceId) => set({ traceId, stepId: undefined }),
  selectStep: (stepId) => set({ stepId }),
}));
