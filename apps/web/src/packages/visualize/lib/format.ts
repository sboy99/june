import type { TraceStep } from "@june/contracts/traces";

const clock = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export const timeOf = (iso: string) => clock.format(new Date(iso));

export const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

/** How long a step took, or what it is waiting for, or how it ended. */
export function timing({ status, durationMs }: TraceStep): string {
  if (status === "pending") return "waiting";
  if (status === "running") return "running…";
  if (status === "fail") return `failed · ${seconds(durationMs)}`;
  if (status === "denied") return `denied · ${seconds(durationMs)}`;
  return seconds(durationMs);
}

/** From the start of the trace to the end of its last step. */
export const totalMs = (traceSteps: readonly TraceStep[]) =>
  Math.max(0, ...traceSteps.map((traceStep) => traceStep.startMs + traceStep.durationMs));
