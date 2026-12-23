# FieldReport

The right panel: a mono, terminal-style report of the threat, the route legs and the background jobs. 260px on `panel`.

- Whole panel in the `mono` style. Section heads are plain uppercase in `text-muted`, not the sans label.
- THREAT: counts with block bars (▮), one per five. Weepers in `yellow`; zero in `text-disabled`.
- LEGS: `✓` done in `green`, `▸` current in `accent`, the rest `text-muted`.
- JOBS: one line per job from the jobs table: `run` green, `fail` red, `wait` disabled.
- No shadow, ever. Below 1100px it overlays the chat and starts closed.
