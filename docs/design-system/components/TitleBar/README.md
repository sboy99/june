# TitleBar

The 34px window bar: window dots, `june`, a breadcrumb, and one settings gear on the right. Nothing else goes up here.

- `j-titlebar` on `chrome`, bottom `border`. App name in the `strong` style; breadcrumb in `text-muted`.
- The gear (`j-icon`) opens the settings popover (`j-menu`, `shadow-popover`). Its first row, Themes, shows the current theme name and opens a submenu to its left.
- The Themes submenu lists the five themes with a three-colour swatch (bg, chrome, accent), the kind (dark or light), and a check on the current one. Picking one sets `data-theme` on the root and saves it.
- Below 600px the window dots and breadcrumb hide, and the submenu opens under the popover.
