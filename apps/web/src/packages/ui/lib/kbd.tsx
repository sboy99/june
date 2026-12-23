import type { ReactNode } from "react";

export type KbdProps = {
  readonly children: ReactNode;
};

/** A key hint. It shows only while an ancestor with the class `group` is hovered or holds focus. */
export function Kbd({ children }: KbdProps) {
  return (
    <kbd className="hidden font-mono text-kbd text-subtle group-focus-within:inline group-hover:inline">
      {children}
    </kbd>
  );
}
