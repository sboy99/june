import { OpAnnouncer } from "./op-announcer.ts";
import { OpApplier } from "./op-applier.ts";
import { OpChecker } from "./op-checker.ts";
import { OpEmbedder } from "./op-embedder.ts";
import type { MemoryWriterDeps } from "./types.ts";

/** The pieces `MemoryWriter` coordinates. */
export interface MemoryWriterParts {
  readonly checker: Pick<OpChecker, "check">;
  readonly embedder: Pick<OpEmbedder, "embed">;
  readonly applier: Pick<OpApplier, "apply">;
  readonly announcer: Pick<OpAnnouncer, "announce">;
}

/** Builds the default pieces for a writer's deps. */
export function createMemoryWriterParts(deps: MemoryWriterDeps): MemoryWriterParts {
  return {
    checker: new OpChecker(deps.gate3),
    embedder: new OpEmbedder(deps.repo, deps.embedder, deps.wantedVersion),
    applier: new OpApplier(deps.repo, deps.ttl, deps.ids),
    announcer: new OpAnnouncer(deps.audit, deps.events),
  };
}
