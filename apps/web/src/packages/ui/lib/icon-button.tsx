import type { ButtonElementProps } from "./button.tsx";
import { focusRing } from "./recipes.ts";

export type IconButtonProps = Omit<ButtonElementProps, "aria-label"> & {
  /** The accessible name, and the tooltip unless `title` says more. */
  readonly label: string;
};

// 28×26: the control token wide, the status bar token tall.
const recipe = `inline-flex h-statusbar w-control shrink-0 cursor-pointer items-center justify-center rounded-md text-muted enabled:hover:bg-selection enabled:hover:text-text aria-expanded:bg-selection aria-expanded:text-text disabled:cursor-default disabled:text-disabled ${focusRing}`;

export function IconButton({ label, title = label, type = "button", ...props }: IconButtonProps) {
  return <button {...props} type={type} title={title} aria-label={label} className={recipe} />;
}
