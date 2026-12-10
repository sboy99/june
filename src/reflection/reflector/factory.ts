import { ReflectionInputs } from "./inputs.ts";
import { ReflectionMemoryWriter } from "./memory-writing.ts";
import { ReflectionProposer } from "./proposer.ts";
import type { ReflectorDeps } from "./types.ts";

/** The three concerns a Reflector coordinates. */
export interface ReflectorParts {
  readonly inputs: Pick<ReflectionInputs, "gather">;
  readonly proposer: Pick<ReflectionProposer, "propose" | "plan">;
  readonly writer: Pick<ReflectionMemoryWriter, "write" | "moveRapport">;
}

export function createReflectorParts(deps: ReflectorDeps): ReflectorParts {
  return {
    inputs: new ReflectionInputs(deps),
    proposer: new ReflectionProposer(deps),
    writer: new ReflectionMemoryWriter(deps),
  };
}
