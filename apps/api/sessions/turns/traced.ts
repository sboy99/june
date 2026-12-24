import type { ITraceSpan } from "@june/core";
import { withSpan } from "@june/core";

import type { TurnDeps } from "./deps.ts";

/** Runs `run` inside a child span of the Turn's root span. */
export const traced = <T>(
  deps: Pick<TurnDeps, "tracer">,
  root: ITraceSpan,
  name: string,
  run: (span: ITraceSpan) => Promise<T>,
): Promise<T> => withSpan(deps.tracer, name, { parent: root }, run);
