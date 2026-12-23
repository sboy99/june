# StatusBar

The 26px footer: panel toggles at both ends, June's state, the world, the counts, and the active model.

- `j-statusbar` on `chrome`, `small` style, `text-muted`, gap 14px.
- Left to right: left panel toggle, state pill (`walking point` with a `live` dot), wind, time to dusk, warning count in `yellow`, error count in `red`, a spacer, the model chip (mono, `accent` dot), right panel toggle.
- The toggles are the only way back to a closed sidebar, so they never hide.
- Below 820px the wind hides; below 600px the dusk timer hides too.
