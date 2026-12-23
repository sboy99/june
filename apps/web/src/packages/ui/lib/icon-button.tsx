import { LabelledButton, type LabelledButtonProps } from "./labelled-button.tsx";

export type IconButtonProps = LabelledButtonProps;

// 28×26: the control token wide, the status bar token tall.
const recipe =
  "h-statusbar w-control text-muted enabled:hover:bg-selection enabled:hover:text-text aria-expanded:bg-selection aria-expanded:text-text";

export function IconButton(props: IconButtonProps) {
  return <LabelledButton {...props} recipe={recipe} />;
}
