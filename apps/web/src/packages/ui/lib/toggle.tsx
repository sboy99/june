import type { IconButtonProps } from "./icon-button.tsx";
import { focusRing } from "./recipes.ts";

export type ToggleProps = Omit<IconButtonProps, "onClick" | "aria-pressed"> & {
  readonly pressed: boolean;
  readonly onPressedChange: (pressed: boolean) => void;
};

// 24×20. No 20px token exists, so the height is two spacing tokens added.
const recipe = `inline-flex h-[calc(var(--space-4)+var(--space-1))] w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-text enabled:hover:bg-selection aria-pressed:bg-toggle disabled:cursor-default disabled:text-disabled ${focusRing}`;

export function Toggle({
  label,
  title = label,
  type = "button",
  pressed,
  onPressedChange,
  ...props
}: ToggleProps) {
  return (
    <button
      {...props}
      type={type}
      title={title}
      aria-label={label}
      aria-pressed={pressed}
      onClick={() => onPressedChange(!pressed)}
      className={recipe}
    />
  );
}
