const ring = "focus-visible:outline-2 focus-visible:outline-accent";

/** The one focus style: every control in `ui` uses it, or its inset form. */
export const focusRing = `${ring} focus-visible:outline-offset-1`;

/**
 * The ring drawn inside the control, for one that a scrolling or floating parent would clip. It is
 * not `focusRing` plus a negative offset: of two offsets, the stylesheet's order picks the winner.
 */
export const insetFocusRing = `${ring} focus-visible:-outline-offset-2`;

/** Where a menu or popover sits: off its trigger, and clear of the viewport's edges. */
export const floatingPosition = { sideOffset: 4, collisionPadding: 8 } as const;

/** A surface that floats above the page: menus, popovers, dialogs, toasts. */
export const floating = "rounded-lg border border-border bg-panel text-text shadow-popover";

/** A choice or a filter that is on or off. */
export const pill = `h-control cursor-pointer rounded-md border border-border px-2p5 text-muted hover:text-text aria-pressed:bg-selection aria-pressed:text-text ${focusRing}`;
