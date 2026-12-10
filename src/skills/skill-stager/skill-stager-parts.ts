import { ReplayEvaluator } from "./replay-evaluator.ts";
import { ReplayRunner } from "./replay-runner.ts";
import { SkillTestReader } from "./skill-test-reader.ts";
import { StagingEnvelopes } from "./staging-envelopes.ts";
import { ToolCeiling } from "./tool-ceiling.ts";
import type { SkillStagerDeps } from "./types.ts";

/** The pieces `SkillStager` coordinates. */
export interface SkillStagerParts {
  readonly ceilings: Pick<ToolCeiling, "outside" | "narrow">;
  readonly tests: Pick<SkillTestReader, "read">;
  readonly envelopes: Pick<StagingEnvelopes, "forUser">;
  readonly replays: Pick<ReplayRunner, "runAll">;
  readonly evaluator: Pick<ReplayEvaluator, "summarise" | "comparisonFailure">;
}

/** Builds the default pieces for a stager's deps. */
export function createSkillStagerParts(deps: SkillStagerDeps): SkillStagerParts {
  const envelopes = new StagingEnvelopes(deps);
  return {
    ceilings: new ToolCeiling(deps),
    tests: new SkillTestReader(),
    envelopes,
    replays: new ReplayRunner(deps, envelopes),
    evaluator: new ReplayEvaluator(),
  };
}
