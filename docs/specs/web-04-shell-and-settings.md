# web-04 · Shell and settings

## Problem Statement

Every view sits in the same frame: the title bar, the tab strip with the view switch, both sidebars, and the status bar. That frame also carries the responsive rules and the panel shortcuts. If each view lays out its own frame, the rules diverge, and closing a sidebar behaves differently per screen.

## Solution

`shell` owns the frame and nothing else. It takes the tabs, the current view, both sidebars and the status bar items as slots, so it never knows what chat or schedules are. `settings` owns the gear popover with its Themes submenu, the model picker, and reset. `App.tsx` fills the slots, and the hash router picks the view.

## User Stories

1. As a user, I want the title bar to show "june", where I am, and one settings gear, so that the top stays quiet.
2. As a user, I want to open settings and pick a theme from a Themes submenu with swatches and a check on the current one, so that I see what I'm choosing.
3. As a user, I want to switch between Chat, Visualize, Schedules and Memory with icon buttons, so that every view is one click away.
4. As a user, I want each view to have its own address (`#chat`, `#visualize`, `#schedules`, `#memory`), so that reload and back work.
5. As a user, I want to close either sidebar with ×, ⌘B or ⌘⌥B, so that I can focus on the chat.
6. As a user, I want the panel toggles in the status bar to always be there, so that I can get a closed panel back.
7. As a user, I want my panel state remembered, so that the app opens the way I left it.
8. As a user on a laptop, I want the right panel to overlay the content below 1100px, so that the chat keeps its width.
9. As a user on a small screen, I want the left panel to overlay below 820px with a shadow, and both to start closed, so that the content comes first.
10. As a phone user, I want the breadcrumb, window dots and timestamps hidden below 600px, so that nothing wraps.
11. As a user, I want the active model in the status bar and a menu to change it, so that I know which model answers.
12. As a user, I want to reset the app's local data from settings, with a confirm, so that I can start clean.
13. As a user, I want Escape to close any open menu, so that I'm never stuck.

## Implementation Decisions

- `shell` entry points: `index.ts` exports `AppShell` (slots: `tabs`, `viewSwitch`, `view`, `left`, `right`, `statusLeft`, `statusRight`, `titleActions`), and `panels.ts` exports `usePanels()`, which returns `{ left, right, toggleLeft, toggleRight, mode }`.
- Panel state lives in a Zustand store inside `shell`, saved to local storage. `mode` is `docked` or `overlay`, set from the 1100 and 820 px breakpoints with `matchMedia`. On first load at narrow widths, both panels start closed.
- Breakpoints come from the `bp-*` tokens. The right sidebar never gets a shadow; the left gets `shadow-overlay` only in overlay mode.
- `shell` registers ⌘B and ⌘⌥B through `shortcuts`.
- `settings` entry points: `SettingsMenu` (for the title bar slot) and `ModelChip` (for the status bar slot). It uses `theme` for themes. The model list comes from config for now; it moves to `api` when the server exposes models.
- Routing is a tiny hash router in the app layer (`app/routes.ts`), not a package. Unknown hashes go to `#chat`.
- `App.tsx` fills the slots with placeholders until each feature stage replaces them.

## Testing Decisions

- Shell tests render `AppShell` with dummy slots and assert that toggles, shortcuts and Escape work, and that panel state persists.
- Playwright runs every view at 1440, 1024, 760 and 400 px in all five themes, with screenshot comparisons.
- Axe runs on the shell with menus open and closed.

## Out of Scope

- Real tabs and status counts (web-05 and web-07 fill those slots).
- Tauri window chrome.

## Further Notes

Agent docs: in `apps/web/AGENTS.md`, add the package map (each package, its entry points, one line on what it owns) and the layering rules, so that an agent knows where new code goes.
