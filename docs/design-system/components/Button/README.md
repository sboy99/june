# Button

Quiet outlined buttons at 28px, one filled accent action per view, and icon buttons for chrome.

| Variant | Class | When |
| --- | --- | --- |
| Primary | `j-btn j-btn-primary` | Send. Once per view. Fill `accent`, text `on-accent`. |
| Default | `j-btn` | Every other choice: "Leave it", "Cancel". Outline `border`. |
| Danger | `j-btn j-btn-danger` | Only inside an ASK row, for the step that cannot be undone. Outline `red`, fill `danger-bg`, text `error-text`. |
| More | `j-btn j-btn-more` | The 44×28 `⋯` inside the composer. Opens the context and tools menu. |
| Icon | `j-icon` | 28×26 title bar buttons (settings gear). Hover and `aria-expanded` use `selection`. |
| Toggle | `j-icon j-icon-sm` + `aria-pressed` | 24×20 panel toggles in the status bar. Pressed uses `toggle`. |

- Labels are verbs in sentence case, two words at most: "Leave it", "Delete". No "OK".
- The safe choice sits left of the destructive one.
- Icon buttons always carry `aria-label` and a `title` that names the shortcut: "Toggle field report (⌘⌥B)".
- Focus is a 2px `accent` outline, 1px offset.
