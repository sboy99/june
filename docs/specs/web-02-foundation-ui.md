# web-02 · Foundation: theme, ui and shortcuts

## Problem Statement

Every screen needs the same buttons, menus, dots, toggles and key hints, in five themes, with working focus and keyboard behaviour. If each feature builds its own, they drift from the design system and from each other, and accessibility gets fixed five times.

## Solution

Three foundation packages that import no other web package:
- `theme` owns which theme is active and remembers it.
- `ui` owns every design system component, built on Radix where behaviour is non-trivial.
- `shortcuts` owns key combos, so ⌘ and Ctrl, typing in inputs, and conflicts are handled once.

## User Stories

1. As a user, I want the app to open in Modest Dark, so that it looks the way it was designed.
2. As a user, I want my theme choice remembered between visits, so that I pick it once.
3. As a user, I want switching themes to be instant with no flash, so that it feels native.
4. As a keyboard user, I want every menu and popover to open, move and close with the keyboard, so that I never need the mouse.
5. As a screen reader user, I want icon buttons to announce their purpose, so that I know what they do.
6. As a user, I want a visible accent focus ring on every control, so that I can see where I am.
7. As a user, I want key hints to appear on hover, not all the time, so that the chrome stays quiet.
8. As a Mac user, I want ⌘ shortcuts, and as a Windows or Linux user, Ctrl shortcuts, so that they feel native on each.
9. As a user typing in the composer, I want single-letter shortcuts not to fire, so that I can type freely.
10. As a developer, I want Button variants (primary, default, danger, more, icon, toggle) that match the design system, so that I never style a button by hand.
11. As a developer, I want a Toast with an Undo action, so that forget, close and delete can be undone the same way everywhere.
12. As a developer, I want one icon set (Chat, Visualize, Schedules, Memory, Gear, both panel toggles), so that the stroke style is consistent.

## Implementation Decisions

- `theme` interface: `ThemeProvider`, `useTheme()` returning `{ theme, setTheme, themes }`, and `THEMES` (id, name, kind, three swatch colours). It sets `data-theme` on `<html>` before first paint (inline boot script) and stores the choice in local storage. An unknown stored id falls back to Modest Dark.
- `ui` entry points: `index.ts` (Button, IconButton, Menu, MenuItem, Submenu, Popover, Dot, Kbd, Toggle, Switch, Tabs, Toast, Dialog) and `icons.ts`. Radix covers Menu, Popover, Dialog, Tabs and Switch; Button, Dot and Kbd are plain elements.
- Component props stay small: variant and size enums, no style props. Class recipes live in `ui`'s `lib/` and use only token utilities.
- `Dot` has a fixed size (6px) and a `tone` (`live`, `fail`, `warn`, `accent`, `off`).
- `shortcuts` interface: `useShortcut(combo, handler, options)`, with combos written as `"mod+b"` and `"mod+alt+b"`, plus `ShortcutSheet`, which lists every registered combo. It ignores events from editable targets unless `allowInInputs` is set. A duplicate registration warns in development.
- Delete the `example` package from web-00.

## Testing Decisions

- Tests render components through `ui`'s entry points in all five themes and assert accessible names and roles, not class names.
- Menu tests drive the keyboard: open, arrow, Enter, Escape, focus return.
- Theme tests: the default is Modest Dark; a stored choice is restored; a bad stored value falls back.
- Shortcut tests: `mod` maps per platform; nothing fires while focus is in a textarea.

## Out of Scope

- Layout (title bar, sidebars, status bar) is web-04.
- Feature-specific components (message rows, trace cards) live in their feature packages.

## Further Notes

No agent doc changes in this stage beyond deleting mentions of the example package, if any were added.
