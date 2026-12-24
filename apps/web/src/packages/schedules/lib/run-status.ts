import type { Run } from "@june/contracts/schedules";
import type { DotTone } from "../../ui/index.ts";

type Look = {
  /** What a Run that ended this way is called. */
  readonly word: string;
  readonly tone: DotTone;
  readonly colour: string;
};

export const runLooks: Record<Run["status"], Look> = {
  running: { word: "running", tone: "accent", colour: "text-accent" },
  succeeded: { word: "ok", tone: "live", colour: "text-text" },
  failed: { word: "fail", tone: "fail", colour: "text-error-text" },
  denied: { word: "denied", tone: "warn", colour: "text-warn-text" },
};
