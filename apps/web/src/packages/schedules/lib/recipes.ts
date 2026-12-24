import { focusRing } from "../../ui/index.ts";

/** A box that is typed or picked in. */
export const field = `min-w-0 rounded-md border border-border bg-bg px-2p5 text-text placeholder:text-subtle aria-invalid:border-red ${focusRing}`;

/** A choice that is on or off. */
export const pill = `h-control cursor-pointer rounded-md border border-border px-2p5 text-muted hover:text-text aria-pressed:bg-selection aria-pressed:text-text ${focusRing}`;

export const note = "text-small text-muted";
