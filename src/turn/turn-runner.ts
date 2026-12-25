import type {
  Admission,
  AdmittedInput,
  Envelope,
  ITraceSpan,
  ITurnRunner,
  TurnExecution,
  TurnInput,
} from "@june/core";

import { TurnRun } from "./turn-run.ts";
import type { TurnRunnerDeps } from "./types.ts";

/** The one `ITurnRunner`: how a Turn runs, for chat and Runs. */
export class TurnRunner implements ITurnRunner {
  constructor(private readonly deps: TurnRunnerDeps) {}

  public async admit(content: string, envelope: Envelope, parent: ITraceSpan): Promise<Admission> {
    const verdict = await this.deps.gates.input(content, envelope, { parent });
    if (verdict.action === "deny") return verdict;
    // The only place an `AdmittedInput` is made: the brand exists in the types alone.
    const input = { text: verdict.text, redactions: verdict.redactions } as AdmittedInput;
    return { action: "allow", input };
  }

  public execute(turn: TurnInput): TurnExecution {
    const run = new TurnRun(this.deps, turn);
    return { events: run.events(), report: () => run.report() };
  }
}
