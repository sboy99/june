import type { ComponentProps } from "react";
import { focusRing } from "./recipes.ts";

/** What every button in `ui` takes: the native props, minus the ones that would restyle it. */
export type ButtonElementProps = Omit<ComponentProps<"button">, "className" | "style">;

export type ButtonProps = ButtonElementProps &
  (
    | { readonly variant?: "default" | "primary" | "danger" }
    /** The `⋯` button: its glyph is not a name. */
    | { readonly variant: "more"; readonly "aria-label": string }
  );

const base = `inline-flex h-control shrink-0 whitespace-nowrap cursor-pointer items-center justify-center rounded-md border text-body disabled:cursor-default disabled:text-disabled ${focusRing}`;

const variants = {
  default: "gap-1.5 border-border bg-transparent px-3 text-text enabled:hover:bg-selection",
  primary:
    "gap-1.5 border-accent bg-accent px-3 font-semibold text-on-accent enabled:hover:border-accent-strong enabled:hover:bg-accent-strong disabled:border-border disabled:bg-transparent",
  danger: "gap-1.5 border-red bg-danger-bg px-3 text-error-text enabled:hover:bg-error-bg",
  // The label column is the 44px token, the width the composer's ⋯ has in the design.
  more: "w-label-col border-border bg-bg text-text enabled:hover:bg-selection",
} as const;

export function Button({ variant = "default", type = "button", ...props }: ButtonProps) {
  return <button {...props} type={type} className={`${base} ${variants[variant]}`} />;
}
