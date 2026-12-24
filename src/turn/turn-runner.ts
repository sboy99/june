import type { Envelope } from "@june/core";

import { TurnRun } from "./turn-run.ts";
import type {
  Admission,
  AdmittedInput,
  TurnExecution,
  TurnInput,
  TurnRunnerDeps,
} from "./types.ts";

/**
 * How a Turn runs, in two ordered steps: `admit` applies Gate 1 to the incoming text, and `execute`
 * runs the Turn on the admitted text only. The caller delivers the events and ends the Turn.
 */
export class TurnRunner {
  constructor(private readonly deps: TurnRunnerDeps) {}

  /** Gate 1. Nothing is stored; a caller can still reject its request. */
  public async admit(content: string, envelope: Envelope): Promise<Admission> {
    const verdict = await this.deps.gates.input(content, envelope);
    if (verdict.action === "deny") return verdict;
    // The only place an `AdmittedInput` is made: the brand exists in the types alone.
    const input = { text: verdict.text, redactions: verdict.redactions } as AdmittedInput;
    return { action: "allow", input };
  }

  /** Nothing runs until the events are read. */
  public execute(turn: TurnInput): TurnExecution {
    const run = new TurnRun(this.deps, turn);
    return { events: run.events(), report: () => run.report() };
  }
}
