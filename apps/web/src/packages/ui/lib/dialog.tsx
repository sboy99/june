import { Dialog as DialogPrimitive } from "radix-ui";
import { type ReactNode, useRef } from "react";
import { floating } from "./recipes.ts";

export type DialogProps = {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  readonly description?: string;
  /** The buttons, the safe choice first: it is the one that gets focus. */
  readonly children: ReactNode;
};

// 384px wide at most: the design's 380, on the spacing grid.
const panel = `fixed top-1/2 left-1/2 z-40 w-[calc(100%-var(--space-8))] max-w-[calc(var(--space-8)*12)] -translate-x-1/2 -translate-y-1/2 p-4 text-body ${floating}`;

/**
 * What focus should go back to. A menu item is gone once its menu closes, so for one this is what
 * opened the menu, which names it. A submenu's opener is itself a menu item: hence the loop.
 */
function focusReturnTarget(element: Element | null): Element | null {
  const menu = element?.closest('[role="menu"]');
  if (!menu) return element;
  return focusReturnTarget(document.getElementById(menu.getAttribute("aria-labelledby") ?? ""));
}

export function Dialog({ open, onOpenChange, title, description, children }: DialogProps) {
  // Radix returns focus to its own Trigger, and this dialog has none: it can be opened from
  // anywhere, a menu item included. So it remembers where focus was.
  const opener = useRef<Element | null>(null);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-scrim" />
        <DialogPrimitive.Content
          {...(description ? {} : { "aria-describedby": undefined })}
          onOpenAutoFocus={() => {
            opener.current = focusReturnTarget(document.activeElement);
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (opener.current instanceof HTMLElement) opener.current.focus();
          }}
          className={panel}
        >
          <DialogPrimitive.Title className="text-strong">{title}</DialogPrimitive.Title>
          {description ? (
            <DialogPrimitive.Description className="mt-1p5 text-muted">
              {description}
            </DialogPrimitive.Description>
          ) : null}
          <div className="mt-4 flex justify-end gap-2">{children}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
