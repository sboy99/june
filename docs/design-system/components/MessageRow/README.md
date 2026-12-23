# MessageRow

A flat, bordered row with a 44px label column on the left: YOU on `panel`, JUNE on `bg` with an `accent` label.

Rows read like a log, not like bubbles. Both sides align left and top, at the same width.

- Structure: `j-msg` + `j-msg-you` or `j-msg-june`, then `j-who` (label), `j-body` (text), `j-ts` (time).
- Padding is `space-3` by `space-4`. The gap between rows is `space-4`. Body text uses the `chat` style (13/22).
- A June row may end with a `j-diff` line: `+ did` in `green` for what changed in the world, `− cost` in `orange` for what it cost. Mono, under a `border-variant` rule.
- The chord line (`j-chord`) is the only decoration June allows, and only in a quiet moment after the work is done. Mono, `text-subtle`, indented to the text column.
- Below 600px the label moves above the text (`.who { width: 100% }`) and the time hides.

Copy rules come from SOUL.md: short declaratives, numbers over adjectives, no exclamation marks, no "I'd be happy to".
