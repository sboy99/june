import { LabelledButton, type LabelledButtonProps } from "./labelled-button.tsx";

export type ToggleProps = Omit<LabelledButtonProps, "onClick" | "aria-pressed"> & {
  readonly pressed: boolean;
  readonly onPressedChange: (pressed: boolean) => void;
};

// 24×20. No 20px token exists, so the height is two spacing tokens added.
const recipe =
  "h-[calc(var(--space-4)+var(--space-1))] w-6 text-text enabled:hover:bg-selection aria-pressed:bg-toggle";

export function Toggle({ pressed, onPressedChange, ...props }: ToggleProps) {
  return (
    <LabelledButton
      {...props}
      aria-pressed={pressed}
      onClick={() => onPressedChange(!pressed)}
      recipe={recipe}
    />
  );
}
