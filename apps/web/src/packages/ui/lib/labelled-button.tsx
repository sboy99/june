import type { ButtonElementProps } from "./button.tsx";
import { focusRing } from "./recipes.ts";

export type LabelledButtonProps = Omit<ButtonElementProps, "aria-label"> & {
  /** The accessible name, and the tooltip unless `title` says more. */
  readonly label: string;
};

const base = `inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md disabled:cursor-default disabled:text-disabled ${focusRing}`;

/** A button whose content is a glyph or icon, so its name is given. `recipe` sizes and colours it. */
export function LabelledButton({
  label,
  title = label,
  type = "button",
  recipe,
  ...props
}: LabelledButtonProps & { readonly recipe: string }) {
  return (
    <button
      {...props}
      type={type}
      title={title}
      aria-label={label}
      className={`${base} ${recipe}`}
    />
  );
}
