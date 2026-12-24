import { useState } from "react";
import { SettingsIcon } from "../../ui/icons.ts";
import { IconButton, Menu, MenuItem, MenuSeparator } from "../../ui/index.ts";
import { ResetDialog } from "./reset-dialog.tsx";
import { ThemeSubmenu } from "./theme-submenu.tsx";

/** The title bar's gear and everything behind it. */
export function SettingsMenu() {
  const [isResetAsked, setResetAsked] = useState(false);

  return (
    <>
      <Menu
        align="end"
        trigger={
          <IconButton label="Settings" title="Settings">
            <SettingsIcon />
          </IconButton>
        }
      >
        <ThemeSubmenu />
        <MenuSeparator />
        <MenuItem onSelect={() => setResetAsked(true)}>Reset local data</MenuItem>
      </Menu>
      <ResetDialog open={isResetAsked} onOpenChange={setResetAsked} />
    </>
  );
}
