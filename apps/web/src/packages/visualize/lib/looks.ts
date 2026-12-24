import type { TraceStep } from "@june/contracts/traces";

type Kind = TraceStep["kind"];

export const kindNames: Readonly<Record<Kind, string>> = {
  input: "input",
  context: "context",
  llm: "llm call",
  tool: "tool",
  state: "state write",
  reply: "reply",
  job: "job",
};

type Tone = { readonly text: string; readonly bar: string; readonly border: string };

const neutral: Tone = { text: "text-muted", bar: "bg-text-muted", border: "border-border" };

const kindTones: Readonly<Partial<Record<Kind, Tone>>> = {
  llm: { text: "text-accent", bar: "bg-accent", border: "border-accent" },
  tool: { ...neutral, text: "text-green", bar: "bg-green" },
  state: { ...neutral, text: "text-orange", bar: "bg-orange" },
};

/** A step that failed or was denied: red, whatever its kind. */
const stopped: Tone = { text: "text-red", bar: "bg-red", border: "border-red" };

export function toneOf({ kind, status }: TraceStep): Tone {
  if (status === "fail" || status === "denied") return stopped;
  return kindTones[kind] ?? neutral;
}
