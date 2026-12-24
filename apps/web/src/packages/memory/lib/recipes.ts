import { focusRing } from "../../ui/index.ts";

/** A text box or a select, as tall as the controls beside it. */
export const field = `h-control min-w-0 rounded-md border border-border bg-panel px-2p5 text-text placeholder:text-subtle ${focusRing}`;

/** A filter that is on or off. */
export const pill = `h-control cursor-pointer rounded-md border border-border px-2p5 text-muted hover:text-text aria-pressed:bg-selection aria-pressed:text-text ${focusRing}`;
