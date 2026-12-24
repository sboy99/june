import { formatCombo, parseCombo } from "./combo.ts";

/** "mod+alt+b" as this platform writes it: "⌘⌥B" on a Mac, "Ctrl+Alt+B" elsewhere. */
export function formatShortcut(combo: string): string {
  return formatCombo(parseCombo(combo));
}
