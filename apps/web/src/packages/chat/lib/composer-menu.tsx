import { formatShortcut, useShortcut } from "../../shortcuts/index.ts";
import { Button, Menu, MenuItem, type MenuProps, MenuSeparator } from "../../ui/index.ts";

export type ComposerAction = {
  readonly label: string;
  /** Ctrl+Shift (⌘⇧) combos that no browser or macOS keeps for itself. */
  readonly combo: string;
  /** Undefined when it cannot be done now: the item is disabled and the keys are left alone. */
  readonly run: (() => void) | undefined;
  /** Shows a line above it. */
  readonly separated?: boolean;
};

type ShortcutProps = {
  readonly combo: string;
  readonly description: string;
  readonly run: () => void;
};

/** A component, so that a disabled action registers nothing. */
function Shortcut({ combo, description, run }: ShortcutProps) {
  useShortcut(combo, run, { allowInInputs: true, description });
  return null;
}

type ComposerMenuProps = Pick<MenuProps, "open" | "onOpenChange" | "onCloseAutoFocus"> & {
  readonly actions: readonly ComposerAction[];
};

/** The `⋯` menu and the keys for what is in it. */
export function ComposerMenu({ actions, ...menu }: ComposerMenuProps) {
  return (
    <>
      {actions.map(({ label, combo, run }) =>
        run ? <Shortcut key={combo} combo={combo} description={label} run={run} /> : null,
      )}
      <Menu
        {...menu}
        side="top"
        trigger={
          <Button variant="more" aria-label="Add context and tools">
            ⋯
          </Button>
        }
      >
        {actions.map(({ label, combo, run, separated }) => (
          <div key={combo} role="none">
            {separated ? <MenuSeparator /> : null}
            <MenuItem hint={formatShortcut(combo)} disabled={!run} onSelect={() => run?.()}>
              {label}
            </MenuItem>
          </div>
        ))}
      </Menu>
    </>
  );
}
