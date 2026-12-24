import type { TracedRun, TraceStep } from "@june/contracts/traces";
import { seconds, timeOf, totalMs } from "./format.ts";

const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** The model of the first LLM step that names one, then what the run spent. */
function totals(traceSteps: readonly TraceStep[]): string {
  const llms = traceSteps.filter((traceStep) => traceStep.kind === "llm");
  const model = llms
    .flatMap((traceStep) => traceStep.rows)
    .find(({ key }) => key === "model")?.value;
  const tools = traceSteps.filter((traceStep) => traceStep.kind === "tool").length;
  const parts = [
    counted(llms.length, "LLM call"),
    counted(tools, "tool"),
    seconds(totalMs(traceSteps)),
  ];
  return (model ? [model, ...parts] : parts).join(" · ");
}

type SummaryProps = {
  readonly run: TracedRun;
  readonly traceSteps: readonly TraceStep[] | undefined;
};

export function Summary({ run, traceSteps }: SummaryProps) {
  return (
    <>
      <h1 className="text-strong">Run at {timeOf(run.startedAt)}</h1>
      {traceSteps ? (
        <span className="font-mono text-small text-muted">{totals(traceSteps)}</span>
      ) : null}
    </>
  );
}
