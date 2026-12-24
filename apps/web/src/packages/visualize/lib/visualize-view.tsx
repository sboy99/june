import type { TracedRun, TraceStep } from "@june/contracts/traces";
import { useActiveThread } from "../../threads/index.ts";
import { LoadFailed } from "../../ui/index.ts";
import { Diagram } from "./diagram.tsx";
import { Inspector } from "./inspector.tsx";
import { RunPicker } from "./run-picker.tsx";
import { useSelection } from "./selection.ts";
import { Summary } from "./summary.tsx";
import { useRuns, useTraceSteps } from "./use-traces.ts";
import { Waterfall } from "./waterfall.tsx";

const note = "text-small text-muted";

/** The diagram and timeline, with the inspector beside them where there is room, else below. */
function TraceSteps({ traceSteps }: { readonly traceSteps: readonly TraceStep[] }) {
  const traceStepId = useSelection((state) => state.traceStepId);
  const callId = useSelection((state) => state.callId);
  const selectTraceStep = useSelection((state) => state.selectTraceStep);
  const selected =
    traceSteps.find((traceStep) => traceStep.id === traceStepId) ??
    traceSteps.find((traceStep) => callId !== undefined && traceStep.callId === callId) ??
    traceSteps.find((traceStep) => traceStep.kind === "llm") ??
    traceSteps[0];
  if (!selected) return <p className={note}>This run has no steps.</p>;
  const onSelect = (traceStep: TraceStep) => selectTraceStep(traceStep.id);
  return (
    <div className="grid items-start gap-3 @3xl:grid-cols-[minmax(0,1fr)_var(--size-inspector)]">
      <div className="flex min-w-0 flex-col gap-3">
        <Diagram traceSteps={traceSteps} selected={selected} onSelect={onSelect} />
        <h2 className="text-label uppercase text-muted">Timeline</h2>
        <Waterfall traceSteps={traceSteps} selected={selected} onSelect={onSelect} />
      </div>
      <Inspector traceStep={selected} />
    </div>
  );
}

type RunProps = {
  /** Newest first. */
  readonly runs: readonly TracedRun[];
  readonly run: TracedRun;
};

function Run({ runs, run }: RunProps) {
  const selectRun = useSelection((state) => state.selectRun);
  const { data: traceSteps, isError, refetch } = useTraceSteps(run.id);
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-3">
        <Summary run={run} traceSteps={traceSteps} />
        <RunPicker runs={runs} picked={run} onPick={selectRun} />
      </div>
      <p className="break-words text-small text-muted">“{run.prompt}”</p>
      {traceSteps ? <TraceSteps traceSteps={traceSteps} /> : null}
      {!traceSteps && isError ? (
        <LoadFailed
          message="This run didn't load. Retry to read it."
          onRetry={() => void refetch()}
        />
      ) : null}
      {!traceSteps && !isError ? <p className={note}>Reading the run.</p> : null}
    </>
  );
}

/** The open thread's runs, showing the picked one, or the newest until one is picked. */
function Runs() {
  const { thread, loading, failed, retry } = useActiveThread();
  const traceId = useSelection((state) => state.traceId);
  const { data: runs, isError, refetch } = useRuns(thread?.id);
  const run = runs?.find(({ id }) => id === traceId) ?? runs?.[0];
  if (runs && run) return <Run key={run.id} runs={runs} run={run} />;
  if (failed) {
    return <LoadFailed message="Routes didn't load. Retry to read them." onRetry={retry} />;
  }
  if (isError) {
    return (
      <LoadFailed message="Runs didn't load. Retry to read them." onRetry={() => void refetch()} />
    );
  }
  if (loading || (thread && !runs)) return <p className={note}>Reading runs.</p>;
  return <p className={note}>No runs in this route yet. Send a message, then come back.</p>;
}

/** A run of the open thread, step by step. */
export function VisualizeView() {
  return (
    <section
      aria-label="Visualize"
      className="@container flex w-full flex-col gap-3 px-8 py-6 max-phone:px-3"
    >
      <Runs />
    </section>
  );
}
