import type { TracedRun, TraceStep } from "@june/contracts/traces";
import { seconds, timeOf, totalMs } from "./format.ts";

const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** The model of the first LLM step that names one, then what the run spent. */
function totals(steps: readonly TraceStep[]): string {
  const llms = steps.filter((step) => step.kind === "llm");
  const model = llms.flatMap((step) => step.rows).find(({ key }) => key === "model")?.value;
  const tools = steps.filter((step) => step.kind === "tool").length;
  const parts = [counted(llms.length, "LLM call"), counted(tools, "tool"), seconds(totalMs(steps))];
  return (model ? [model, ...parts] : parts).join(" · ");
}

type SummaryProps = {
  readonly run: TracedRun;
  readonly steps: readonly TraceStep[] | undefined;
};

export function Summary({ run, steps }: SummaryProps) {
  return (
    <>
      <h1 className="text-strong">Run at {timeOf(run.startedAt)}</h1>
      {steps ? <span className="font-mono text-small text-muted">{totals(steps)}</span> : null}
    </>
  );
}
