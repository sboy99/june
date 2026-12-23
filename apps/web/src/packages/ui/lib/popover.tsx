import { Popover as PopoverPrimitive } from "radix-ui";
import type { ReactElement, ReactNode } from "react";
import type { MenuProps } from "./menu.tsx";
import { floating, floatingPosition } from "./recipes.ts";

export type PopoverProps = Pick<MenuProps, "side" | "align"> & {
  /** The element that opens it: a `Button` or an `IconButton`. */
  readonly trigger: ReactElement;
  readonly label: string;
  readonly children: ReactNode;
};

export function Popover({
  trigger,
  label,
  side = "bottom",
  align = "start",
  children,
}: PopoverProps) {
  return (
    <PopoverPrimitive.Root>
      <PopoverPrimitive.Trigger asChild>{trigger}</PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          aria-label={label}
          side={side}
          align={align}
          {...floatingPosition}
          className={`z-50 max-w-(--radix-popover-content-available-width) p-3 text-small ${floating}`}
        >
          {children}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
