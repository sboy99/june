import { ConclusionBuilder } from "./conclusion-builder.ts";
import { ReplyDeliverer } from "./reply-deliverer.ts";
import { RunPayloadParser } from "./run-payload-parser.ts";
import type { RunJobHandlerDeps } from "./types.ts";

/** The pieces `RunJobHandler` coordinates. */
export interface RunJobParts {
  readonly payloads: Pick<RunPayloadParser, "parse" | "runIdFor">;
  readonly conclusions: Pick<ConclusionBuilder, "build" | "alertSummary">;
  readonly replies: Pick<ReplyDeliverer, "deliver">;
}

/** Builds the default pieces for a handler's deps. */
export function createRunJobParts(deps: Pick<RunJobHandlerDeps, "sessions">): RunJobParts {
  return {
    payloads: new RunPayloadParser(),
    conclusions: new ConclusionBuilder(),
    replies: new ReplyDeliverer(deps.sessions),
  };
}
