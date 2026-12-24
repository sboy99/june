import { DropdownMenu } from "radix-ui";
import type { ReactElement, ReactNode } from "react";
import { floating, floatingPosition, insetFocusRing } from "./recipes.ts";

export type MenuProps = {
  /** The element that opens the menu and names it: a `Button` or an `IconButton`. */
  readonly trigger: ReactElement;
  /** Which side of the trigger it opens on. It flips when there is no room. */
  readonly side?: "top" | "bottom";
  readonly align?: "start" | "end";
  readonly children: ReactNode;
  /** With `onOpenChange`, lets the caller open and close it. */
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  /** Runs as focus returns to the trigger. Prevent the default to put it elsewhere. */
  readonly onCloseAutoFocus?: (event: Event) => void;
};

// 224px wide at least: the design's 220, on the spacing grid.
const surface = `z-50 min-w-[calc(var(--space-8)*7)] py-1 text-small ${floating}`;

// Where neither side of its row has room, as on a phone, the submenu slides back over its parent.
const submenuSurface = `${surface} data-[side=left]:translate-x-[max(0%,calc(100%-var(--radix-dropdown-menu-content-available-width)))] data-[side=right]:translate-x-[min(0%,calc(var(--radix-dropdown-menu-content-available-width)-100%))]`;

export function Menu({
  trigger,
  side = "bottom",
  align = "start",
  children,
  onCloseAutoFocus,
  ...state
}: MenuProps) {
  return (
    <DropdownMenu.Root {...state}>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side={side}
          align={align}
          {...floatingPosition}
          {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
          className={surface}
        >
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

// The design's row is padded 3px: halfway between the two smallest spacing tokens. No `outline-none`:
// it would also unset the style of the focus ring. The pointer focuses the row it is over, which the
// browser may count as visible focus, so a hovered row keeps only its fill.
// Muted text is too faint on the selection fill (under 4.5:1 in some themes), so a filled row's
// secondary text takes the full text colour.
const secondary =
  "text-muted group-data-highlighted/row:text-text group-data-[state=open]/row:text-text";

const row = `group/row flex cursor-pointer items-center gap-2p5 px-2p5 py-[calc((var(--space-0p5)+var(--space-1))/2)] select-none data-highlighted:bg-selection data-disabled:cursor-default data-disabled:text-disabled ${insetFocusRing} hover:focus-visible:outline-transparent`;

export type MenuItemProps = {
  readonly onSelect: () => void;
  /** The key that does the same thing, shown at the far end. */
  readonly hint?: string;
  readonly disabled?: boolean;
  readonly children: ReactNode;
};

export function MenuItem({ hint, children, ...props }: MenuItemProps) {
  return (
    <DropdownMenu.Item {...props} className={row}>
      {children}
      {hint ? <span className={`ml-auto pl-3 ${secondary}`}>{hint}</span> : null}
    </DropdownMenu.Item>
  );
}

export function MenuSeparator() {
  return <DropdownMenu.Separator className="my-1 border-t border-border-variant" />;
}

export type SubmenuProps = {
  readonly label: string;
  /** What is chosen inside, shown on the row that opens it. */
  readonly value?: string;
  readonly children: ReactNode;
};

export function Submenu({ label, value, children }: SubmenuProps) {
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger className={`${row} data-[state=open]:bg-selection`}>
        {label}
        <span className={`ml-auto pl-3 ${secondary}`}>{value}</span>
        <span aria-hidden="true" className={secondary}>
          ›
        </span>
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent
          collisionPadding={floatingPosition.collisionPadding}
          className={submenuSurface}
        >
          {children}
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
}

export type MenuRadioGroupProps = {
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  readonly children: ReactNode;
};

export function MenuRadioGroup(props: MenuRadioGroupProps) {
  return <DropdownMenu.RadioGroup {...props} />;
}

export type MenuRadioItemProps = {
  readonly value: string;
  readonly children: ReactNode;
};

/** One choice of a `MenuRadioGroup`, with a check on the chosen one. */
export function MenuRadioItem({ value, children }: MenuRadioItemProps) {
  return (
    <DropdownMenu.RadioItem value={value} className={row}>
      {children}
      {/* The check's column is kept when empty, so choosing does not move the rows. */}
      <span aria-hidden="true" className="ml-auto w-3 text-accent">
        <DropdownMenu.ItemIndicator>✓</DropdownMenu.ItemIndicator>
      </span>
    </DropdownMenu.RadioItem>
  );
}
