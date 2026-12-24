import type { CallId, TraceId } from "@june/contracts/ids";
import type { TracedRun, TraceStep } from "@june/contracts/traces";
import { useEffect } from "react";
import { useActiveThread } from "../../threads/index.ts";
import { Button, LoadFailed } from "../../ui/index.ts";
import { Diagram } from "./diagram.tsx";
import { Inspector } from "./inspector.tsx";
import { RunPicker } from "./run-picker.tsx";
import { useSelection } from "./selection.ts";
import { Summary } from "./summary.tsx";
import { useRuns, useTraceSteps } from "./use-traces.ts";
import { Waterfall } from "./waterfall.tsx";

const note = "text-small text-muted";

/** A call's own step; while it waits for an answer, only the wait for that answer has its id. */
function ofCall(traceSteps: readonly TraceStep[], callId: CallId | undefined) {
  if (callId === undefined) return undefined;
  const ran = traceSteps.filter((traceStep) => traceStep.callId === callId);
  return ran.find((traceStep) => traceStep.kind === "tool") ?? ran[0];
}

/** The diagram and timeline, with the inspector beside them where there is room, else below. */
function TraceSteps({ traceSteps }: { readonly traceSteps: readonly TraceStep[] }) {
  const traceStepId = useSelection((state) => state.traceStepId);
  const callId = useSelection((state) => state.callId);
  const selectTraceStep = useSelection((state) => state.selectTraceStep);
  const selected =
    traceSteps.find((traceStep) => traceStep.id === traceStepId) ??
    ofCall(traceSteps, callId) ??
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

type ReadStepsProps = {
  readonly read: ReturnType<typeof useTraceSteps>;
  readonly failure: string;
};

/** A run's steps once read, and till then what is happening. */
function ReadSteps({ read: { data: traceSteps, isError, refetch }, failure }: ReadStepsProps) {
  if (traceSteps) return <TraceSteps traceSteps={traceSteps} />;
  if (isError) return <LoadFailed message={failure} onRetry={() => void refetch()} />;
  return <p className={note}>Reading the run.</p>;
}

type RunProps = {
  /** Newest first. */
  readonly runs: readonly TracedRun[];
  readonly run: TracedRun;
};

function Run({ runs, run }: RunProps) {
  const selectRun = useSelection((state) => state.selectRun);
  const read = useTraceSteps(run.id);
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-3">
        <Summary run={run} traceSteps={read.data} />
        <RunPicker runs={runs} picked={run} onPick={selectRun} />
      </div>
      <p className="break-words text-small text-muted">“{run.prompt}”</p>
      <ReadSteps read={read} failure="This run didn't load. Retry to read it." />
    </>
  );
}

/** A picked run the thread's list does not hold, as an older one than it reaches: read by its id. */
function UnlistedRun({ traceId }: { readonly traceId: TraceId }) {
  const showNewest = useSelection((state) => state.showNewest);
  const read = useTraceSteps(traceId);
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-strong">An earlier run</h1>
        <Button onClick={showNewest}>Show the newest run</Button>
      </div>
      <ReadSteps read={read} failure="That run isn't available." />
    </>
  );
}

/** The open thread's runs, showing the picked one, or the newest until one is picked. */
function Runs() {
  const { thread, loading, failed, retry } = useActiveThread();
  const traceId = useSelection((state) => state.traceId);
  const threadId = useSelection((state) => state.threadId);
  const openThread = useSelection((state) => state.openThread);
  const openId = thread?.id;
  useEffect(() => {
    if (openId && traceId) openThread(openId);
  }, [openId, traceId, openThread]);
  // A run picked in another thread is not this one's to show.
  const picked = threadId === undefined || threadId === openId ? traceId : undefined;
  const { data: runs, isError, refetch } = useRuns(openId);
  const run = picked === undefined ? runs?.[0] : runs?.find(({ id }) => id === picked);
  if (runs && run) return <Run key={run.id} runs={runs} run={run} />;
  if (runs && picked) return <UnlistedRun key={picked} traceId={picked} />;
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
