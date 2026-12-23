import type { ReactNode } from "react";

const reveals = {
  hover: "hidden group-hover:inline group-focus-within:inline",
  always: "inline",
} as const;

export type KbdProps = {
  readonly children: ReactNode;
  /**
   * `hover` (the default) shows the hint only while an ancestor with the class `group` is hovered
   * or holds focus. `always` is for places the user opened to read hints.
   */
  readonly reveal?: keyof typeof reveals;
};

export function Kbd({ children, reveal = "hover" }: KbdProps) {
  return <kbd className={`font-mono text-kbd text-subtle ${reveals[reveal]}`}>{children}</kbd>;
}
